import { create } from 'zustand';
import type { TelemetryFrame, SessionSummary, ImportedSession, ParticipantInfo } from '@/types/telemetry';

// Copies the viewed car's slot from the per-car arrays into the top-level fields the panels
// read. Frames without those arrays pass through unchanged.
function projectCar(frame: TelemetryFrame, carIndex: number): TelemetryFrame {
  if (!frame.telemetry_all && !frame.motion_all && !frame.lap_all) return frame;
  return {
    ...frame,
    telemetry: frame.telemetry_all?.[carIndex] ?? frame.telemetry,
    motion:    frame.motion_all?.[carIndex]    ?? frame.motion,
    lap:       frame.lap_all?.[carIndex]       ?? frame.lap,
    status:    frame.status_all?.[carIndex]    ?? frame.status,
    damage:    frame.damage_all?.[carIndex]    ?? frame.damage,
  };
}

// Frame history lives outside Zustand: at 30 fps, storing it there would copy the array and
// notify subscribers on every frame. Consumers call getFrameHistory().
const MAX_HISTORY = 1000;
const _frameHistory: TelemetryFrame[] = [];

export function getFrameHistory(): TelemetryFrame[] {
  return _frameHistory;
}

export function clearFrameHistory(): void {
  _frameHistory.length = 0;
}

interface TelemetryState {
  currentFrame: TelemetryFrame | null;
  lastFrameTime: number | null;

  // Which car the dashboard shows; null follows the player's own.
  selectedCarIndex: number | null;
  participants: ParticipantInfo[];

  session: SessionSummary | null;

  importedSessions: ImportedSession[];

  connected: boolean;
  connecting: boolean;
  replayMode: boolean;
  recording: boolean;

  importModalOpen: boolean;
  // Fastest lap of anyone this session, for the header.
  sessionBest: { ms: number; carIndex: number } | null;

  setCurrentFrame: (frame: TelemetryFrame) => void;
  setSelectedCarIndex: (index: number | null) => void;
  setSession: (session: SessionSummary) => void;
  setConnected: (connected: boolean) => void;
  setConnecting: (connecting: boolean) => void;
  setReplayMode: (replay: boolean) => void;
  setRecording: (recording: boolean) => void;
  setImportedSessions: (sessions: ImportedSession[]) => void;
  addImportedSession: (session: ImportedSession) => void;
  removeImportedSession: (id: string) => void;
  setImportModalOpen: (open: boolean) => void;
  setSessionBest: (best: { ms: number; carIndex: number } | null) => void;
}

export const useTelemetryStore = create<TelemetryState>((set, get) => ({
  currentFrame: null,
  lastFrameTime: null,
  selectedCarIndex: null,
  participants: [],
  session: null,
  importedSessions: [],
  connected: false,
  connecting: false,
  replayMode: false,
  recording: false,
  importModalOpen: false,
  sessionBest: null,

  setCurrentFrame: (frame) => {
    const { currentFrame: prev, selectedCarIndex, participants } = get();
    // Frames are partial: what a frame does not carry keeps its last value.
    const merged: TelemetryFrame = { ...prev, ...frame };

    const effIndex = selectedCarIndex ?? merged.player_car_index ?? 0;
    const projected = projectCar(merged, effIndex);

    if (_frameHistory.length >= MAX_HISTORY) _frameHistory.shift();
    _frameHistory.push(projected);

    // Refresh the participants list only when a new one arrives (keeps a stable
    // reference so the selector doesn't re-render on every telemetry frame).
    const nextParticipants = frame.participants ?? participants;
    set({
      currentFrame: projected,
      lastFrameTime: Date.now(),
      ...(nextParticipants !== participants ? { participants: nextParticipants } : {}),
    });
  },

  setSelectedCarIndex: (index) => {
    const { currentFrame } = get();
    if (currentFrame) {
      const effIndex = index ?? currentFrame.player_car_index ?? 0;
      set({ selectedCarIndex: index, currentFrame: projectCar(currentFrame, effIndex) });
    } else {
      set({ selectedCarIndex: index });
    }
  },

  setSession: (session) => set({ session }),
  setConnected: (connected) => set({ connected }),
  setConnecting: (connecting) => set({ connecting }),
  setReplayMode: (replayMode) => set({ replayMode }),
  setRecording: (recording) => set({ recording }),

  setImportedSessions: (sessions) => set({ importedSessions: sessions }),
  addImportedSession: (session) => set({ importedSessions: [session, ...get().importedSessions] }),
  removeImportedSession: (id) => set({ importedSessions: get().importedSessions.filter(s => s.id !== id) }),
  setImportModalOpen: (open) => set({ importModalOpen: open }),
  setSessionBest: (best) => set({ sessionBest: best }),
}));
