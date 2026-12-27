import { useEffect, useState } from 'react';
import type { GridLap, ReplayField } from '@/stores/replayStore';
import type { ImportedLap, ImportedSession } from '@/types/telemetry';
import { API_URL } from '@/utils/api';
import type { LoadedLap } from '@/utils/lapLabels';
import { normalizeImportedSamples, withSectors, type TelemetryPoint } from '@/utils/telemetryAdapter';

export type RecordedSession = ImportedSession & { laps: ImportedLap[] };

// One session with every lap's samples, the rest of the grid when it was recorded
// live, and which laps are picked for comparison.
export function useRecordedSession(sessionId: string | undefined) {
  const [session, setSession] = useState<RecordedSession | null>(null);
  const [laps, setLaps] = useState<LoadedLap[]>([]);
  const [field, setField] = useState<ReplayField | null>(null);
  const [grid, setGrid] = useState<GridLap[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (!sessionId) { setSession(null); setLaps([]); setSelected([]); setField(null); setGrid([]); return; }
    setField(null);
    setGrid([]);
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch(`${API_URL}/api/import/sessions/${sessionId}`);
        if (!res.ok) { if (!cancelled) setSession(null); return; }
        const data = await res.json() as RecordedSession;
        // The rest of the grid, when the session was recorded live
        fetch(`${API_URL}/api/import/sessions/${sessionId}/field`).then(r => (r.ok ? r.json() : null)).then(f => {
          if (cancelled || !f) return;
          setField({ playerCarIndex: f.player_car_index ?? null, participants: f.participants ?? [], carTeamIds: f.car_team_ids ?? [], laps: f.laps ?? [] });
        }).catch(() => {});
        fetch(`${API_URL}/api/import/sessions/${sessionId}/grid`).then(r => (r.ok ? r.json() : null)).then(g => {
          if (!cancelled && g) setGrid(g.laps ?? []);
        }).catch(() => {});
        // The pit lane before the line has negative lap distance: an out-lap starts at the line.
        const onTrack = (samples: TelemetryPoint[]) => samples.filter(s => (s.cumulative_distance ?? 0) >= 0);
        const loaded = await Promise.all(data.laps.map(async (meta): Promise<LoadedLap> => {
          const r = await fetch(`${API_URL}/api/import/laps/${meta.id}/resampled`);
          if (r.ok) return { meta, samples: withSectors(onTrack((await r.json()).samples as TelemetryPoint[]), meta) };
          const raw = await fetch(`${API_URL}/api/import/laps/${meta.id}/telemetry`);
          return { meta, samples: raw.ok ? onTrack(normalizeImportedSamples((await raw.json()).samples)) : [] };
        }));
        if (cancelled) return;
        // The player's laps in order, then the ghosts
        const ordered = [...loaded].sort((a, b) => Number(!!a.meta.ghost) - Number(!!b.meta.ghost) || a.meta.lap_number - b.meta.lap_number);
        setSession(data);
        setLaps(ordered);
        // Start on the fastest clean lap so the page opens with something to read,
        // laid over the rival's lap when the session has one.
        const byTime = (a: LoadedLap, b: LoadedLap) => (a.meta.lap_time_ms ?? 0) - (b.meta.lap_time_ms ?? 0);
        const fastest = ordered
          .filter(l => !l.meta.ghost && l.meta.valid && !l.meta.partial && (l.meta.lap_time_ms ?? 0) > 0)
          .sort(byTime)[0] ?? ordered.find(l => !l.meta.ghost) ?? ordered[0];
        const rival = ordered.filter(l => l.meta.ghost && (l.meta.lap_time_ms ?? 0) > 0).sort(byTime)[0];
        setSelected([fastest, rival].filter((l): l is LoadedLap => !!l).map(l => l.meta.id));
      } catch (err) {
        console.error('Failed to load session:', err);
        if (!cancelled) setSession(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [sessionId]);

  return { session, setSession, laps, setLaps, field, grid, loading, selected, setSelected };
}
