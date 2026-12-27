import { useCallback, useEffect, useRef, useState } from 'react';

// Graph padding must match TelemetryGraphCanvas so cursor maths line up.
const GRAPH_PAD = { left: 50, right: 60 };

// The trace's cursor and zoom: hover to read, click to lock, wheel to zoom, drag to pan.
// Starts over whenever `resetKey` changes.
export function useGraphView(resetKey: string) {
  const [cursorLocked, setCursorLocked] = useState(false);
  const [lockedPosition, setLockedPosition] = useState(0);
  const [hoverPosition, setHoverPosition] = useState(0);
  const hoverPositionRef = useRef(0);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [zoomRange, setZoomRange] = useState<[number, number]>([0, 1]);
  const isDragging = useRef(false);
  const hasDragged = useRef(false);
  const dragStartX = useRef(0);
  const dragStartZoom = useRef<[number, number]>([0, 1]);
  const graphRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setZoomRange([0, 1]);
    setLockedPosition(0);
    setHoverPosition(0);
    hoverPositionRef.current = 0;
    setCursorLocked(false);
  }, [resetKey]);

  const positionFromX = useCallback((clientX: number): number => {
    const el = graphRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const width = rect.width - GRAPH_PAD.left - GRAPH_PAD.right;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left - GRAPH_PAD.left) / width));
    const [zs, ze] = zoomRange;
    return zs + ratio * Math.max(1e-9, ze - zs);
  }, [zoomRange]);

  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  useEffect(() => {
    wheelRef.current = (e: WheelEvent) => {
      if (!resetKey) return; // no laps, no graph: let the page scroll
      e.preventDefault();
      const el = graphRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const width = rect.width - GRAPH_PAD.left - GRAPH_PAD.right;
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - GRAPH_PAD.left) / width));
      const [zs, ze] = zoomRange;
      const span = ze - zs;
      const next = Math.max(0.005, Math.min(1, span * (e.deltaY < 0 ? 0.85 : 1.15)));
      const centre = zs + ratio * span;
      let start = centre - ratio * next;
      let end = start + next;
      if (start < 0) { start = 0; end = next; }
      if (end > 1) { end = 1; start = Math.max(0, 1 - next); }
      setZoomRange([start, end]);
    };
  }, [zoomRange, resetKey]);

  useEffect(() => {
    const el = graphRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
  }, []);

  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    isDragging.current = true;
    hasDragged.current = false;
    dragStartX.current = e.clientX;
    dragStartZoom.current = [...zoomRange];
  };

  const onMouseMove = (e: React.MouseEvent) => {
    const el = graphRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!isDragging.current) {
      const pos = positionFromX(e.clientX);
      hoverPositionRef.current = pos;
      setHoverPosition(pos);
      setHoverPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      return;
    }
    const dx = e.clientX - dragStartX.current;
    if (Math.abs(dx) > 4) hasDragged.current = true;
    const width = rect.width - GRAPH_PAD.left - GRAPH_PAD.right;
    const [ds, de] = dragStartZoom.current;
    const span = de - ds;
    const shift = -(dx / width) * span;
    let start = ds + shift;
    let end = de + shift;
    if (start < 0) { start = 0; end = span; }
    if (end > 1) { end = 1; start = Math.max(0, 1 - span); }
    setZoomRange([start, end]);
  };

  const onMouseUp = () => {
    if (isDragging.current && !hasDragged.current) {
      if (cursorLocked) setCursorLocked(false);
      else { setLockedPosition(hoverPositionRef.current); setCursorLocked(true); }
    }
    isDragging.current = false;
  };

  const onMouseLeave = () => {
    isDragging.current = false;
    if (!cursorLocked) setHoverPos(null);
  };

  return {
    graphRef,
    handlers: { onMouseDown, onMouseMove, onMouseUp, onMouseLeave },
    position: cursorLocked ? lockedPosition : hoverPosition,
    pointer: hoverPos,
    cursorLocked,
    zoomRange,
    setZoomRange,
  };
}
