import { useEffect, useRef, useCallback } from 'react';
import { decode } from '@msgpack/msgpack';
import { useTelemetryStore } from '@/stores/telemetryStore';
import type { TelemetryFrame } from '@/types/telemetry';

const WS_URL = import.meta.env.VITE_WS_URL || (import.meta.env.DEV
  ? 'ws://localhost:8000/ws'
  : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`);

/** Cap live frame store updates to ~30 fps to reduce React render pressure. */
const FLUSH_INTERVAL_MS = 33;
const RECONNECT_DELAY_MS = 3000;

/** Keeps a WebSocket to the backend open and feeds live frames into the telemetry store. */
export function useWebSocket() {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const flushIntervalRef = useRef<ReturnType<typeof setInterval>>();
  const pendingFrameRef = useRef<Partial<TelemetryFrame> | null>(null);
  const { setConnected, setConnecting, setCurrentFrame } = useTelemetryStore();

  // Flush pending merged frames to the store at a capped rate.
  const startFlushLoop = useCallback(() => {
    if (flushIntervalRef.current) return;
    flushIntervalRef.current = setInterval(() => {
      const frame = pendingFrameRef.current;
      if (frame) {
        pendingFrameRef.current = null;
        // While a recording plays back, the replay owns the store.
        if (!useTelemetryStore.getState().replayMode) setCurrentFrame(frame as TelemetryFrame);
      }
    }, FLUSH_INTERVAL_MS);
  }, [setCurrentFrame]);

  const stopFlushLoop = useCallback(() => {
    if (flushIntervalRef.current) {
      clearInterval(flushIntervalRef.current);
      flushIntervalRef.current = undefined;
    }
  }, []);

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    setConnecting(true);

    try {
      const ws = new WebSocket(WS_URL);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        setConnecting(false);
        ws.send(JSON.stringify({ action: 'subscribe', channel: 'live' }));
        startFlushLoop();
      };

      ws.onmessage = (event) => {
        // Telemetry is binary; text messages only acknowledge the subscription.
        if (!(event.data instanceof ArrayBuffer)) return;
        try {
          // Each packet type carries part of the frame, so they add up until the next flush.
          const packet = decode(event.data) as Partial<TelemetryFrame>;
          pendingFrameRef.current = { ...pendingFrameRef.current, ...packet };
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        setConnected(false);
        setConnecting(false);
        wsRef.current = null;
        stopFlushLoop();
        pendingFrameRef.current = null;
        reconnectTimeoutRef.current = setTimeout(connect, RECONNECT_DELAY_MS);
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      setConnecting(false);
      reconnectTimeoutRef.current = setTimeout(connect, RECONNECT_DELAY_MS);
    }
  }, [setConnected, setConnecting, startFlushLoop, stopFlushLoop]);

  const disconnect = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
    }
    stopFlushLoop();
    pendingFrameRef.current = null;
    // Closed on purpose: its onclose would reconnect and tear down whatever replaced it.
    if (wsRef.current) wsRef.current.onclose = null;
    wsRef.current?.close();
    wsRef.current = null;
    setConnected(false);
  }, [setConnected, stopFlushLoop]);

  useEffect(() => {
    connect();
    return disconnect;
  }, [connect, disconnect]);
}
