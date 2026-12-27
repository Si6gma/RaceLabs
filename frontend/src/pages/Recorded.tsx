import { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useReplay } from '@/stores/replayStore';
import { useSettings } from '@/stores/settingsStore';
import { useTelemetryStore } from '@/stores/telemetryStore';
import { useGraphView } from '@/hooks/useGraphView';
import { useRecordedSession } from '@/hooks/useRecordedSession';
import TelemetryGraphCanvas, { DEFAULT_VISIBLE } from '@/components/TelemetryGraphCanvas';
import TrackMapViewer from '@/components/TrackMapViewer';
import ZoomRangeBar from '@/components/ZoomRangeBar';
import ImportModal from '@/components/ImportModal';
import GraphTooltip from '@/components/recorded/GraphTooltip';
import LapAnalysisPanel from '@/components/recorded/LapAnalysisPanel';
import LapList from '@/components/recorded/LapList';
import SessionList from '@/components/recorded/SessionList';
import TrackColourControls from '@/components/recorded/TrackColourControls';
import type { TelemetryPoint } from '@/utils/telemetryAdapter';
import { API_URL, apiFetch } from '@/utils/api';
import { analyseLaps } from '@/utils/lapAnalysis';
import { LAP_COLORS, MAX_SELECTED, UNSELECTED, lapLabels, type LoadedLap } from '@/utils/lapLabels';

const REFUSED_MS = 2500;

function sampleAt(samples: TelemetryPoint[], pos: number): TelemetryPoint | null {
  if (!samples.length) return null;
  const idx = Math.max(0, Math.min(samples.length - 1, Math.round(pos * (samples.length - 1))));
  return samples[idx];
}

export default function Recorded() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const importedSessions = useTelemetryStore(s => s.importedSessions);
  const setImportedSessions = useTelemetryStore(s => s.setImportedSessions);
  const removeImportedSession = useTelemetryStore(s => s.removeImportedSession);
  const loadReplay = useReplay(s => s.load);
  const segments = useSettings(s => s.segments);
  const trackColouring = useSettings(s => s.trackColouring);
  const speedUnit = useSettings(s => s.speedUnit);
  const replaySpeed = useSettings(s => s.replaySpeed);

  const { session, setSession, laps, setLaps, field, grid, loading, selected, setSelected } = useRecordedSession(sessionId);
  const [visibleChannels, setVisibleChannels] = useState<Set<string>>(new Set(DEFAULT_VISIBLE));
  const [refused, setRefused] = useState<string | null>(null);

  // ── Sessions: one list, live recordings and CSV imports alike ───────────────
  const refreshSessions = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/import/sessions`);
      if (res.ok) {
        const data = await res.json();
        setImportedSessions(data.sessions ?? []);
      }
    } catch (err) {
      console.error('Failed to load sessions:', err);
    }
  }, [setImportedSessions]);

  useEffect(() => {
    refreshSessions();
    const id = setInterval(refreshSessions, 10000);
    return () => clearInterval(id);
  }, [refreshSessions]);

  // ── The laps picked for comparison ──────────────────────────────────────────
  const selectedLaps = useMemo(
    () => selected.map(id => laps.find(l => l.meta.id === id)).filter((l): l is LoadedLap => !!l),
    [selected, laps],
  );
  const labels = useMemo(() => lapLabels(laps, selected), [laps, selected]);
  const view = useGraphView(selected.join(','));

  const toggleLap = (id: string) => {
    setSelected(prev => {
      if (prev.includes(id)) return prev.filter(x => x !== id);
      if (prev.length >= MAX_SELECTED) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  const toggleChannel = (key: string) => {
    setVisibleChannels(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  // Two laps or more: the delta trace is the first thing to read, so draw it.
  const comparing = selected.length >= 2;
  useEffect(() => {
    setVisibleChannels(prev => {
      const next = new Set(prev);
      if (comparing) next.add('delta_time'); else next.delete('delta_time');
      return next;
    });
  }, [comparing, selected]);

  const currentPoints = useMemo(
    () => selectedLaps
      .map(lap => { const point = sampleAt(lap.samples, view.position); return point ? { point, color: labels.colourOf(lap.meta.id) } : null; })
      .filter((p): p is { point: TelemetryPoint; color: string } => !!p),
    [selectedLaps, view.position, labels],
  );

  const analysis = useMemo(
    () => analyseLaps(selectedLaps.map(l => ({ id: l.meta.id, samples: l.samples })), segments),
    [selectedLaps, segments],
  );

  // Built once per selection, never per hover: the canvases compare these by
  // identity to decide whether the data layer needs redrawing.
  const graphLaps = useMemo(
    () => selectedLaps.map((l, i) => {
      const delta = analysis?.perLap[i]?.delta;
      const data = delta ? l.samples.map((s, k) => ({ ...s, delta_time: delta[k] })) : l.samples.map(s => ({ ...s, delta_time: 0 }));
      return { data, color: LAP_COLORS[i] ?? UNSELECTED };
    }),
    [selectedLaps, analysis],
  );
  const tooltipSample = graphLaps[0] ? sampleAt(graphLaps[0].data, view.position) : null;

  // ── Session actions ─────────────────────────────────────────────────────────
  // A write that did not happen says why for a moment. Null when it was refused or never arrived.
  const write = async (path: string, init: RequestInit): Promise<Response | null> => {
    const res = await apiFetch(`${API_URL}${path}`, init).catch(() => null);
    if (res?.ok) return res;
    setRefused(res?.status === 403 ? 'Key needed' : 'Not saved');
    setTimeout(() => setRefused(null), REFUSED_MS);
    return null;
  };
  const patch = (path: string, body: unknown) =>
    write(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const exportSession = async () => {
    if (!session) return;
    const res = await fetch(`${API_URL}/api/import/sessions/${session.id}/export?format=csv`);
    if (!res.ok) return;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `${session.name}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const deleteSession = async () => {
    if (!session || !await write(`/api/import/sessions/${session.id}`, { method: 'DELETE' })) return;
    removeImportedSession(session.id);
    navigate('/recorded');
  };

  const renameLap = async (id: string, nickname: string) => {
    const value = nickname.trim();
    const current = laps.find(l => l.meta.id === id)?.meta.nickname ?? '';
    if (value === current || !await patch(`/api/import/laps/${id}`, { nickname: value })) return;
    setLaps(prev => prev.map(l => (l.meta.id === id ? { ...l, meta: { ...l.meta, nickname: value || null } } : l)));
  };

  const renameSession = async (name: string) => {
    const trimmed = name.trim();
    if (!session || !trimmed || trimmed === session.name) return;
    if (!await patch(`/api/import/sessions/${session.id}`, { name: trimmed })) return;
    setSession({ ...session, name: trimmed });
    setImportedSessions(importedSessions.map(s => (s.id === session.id ? { ...s, name: trimmed } : s)));
  };

  const playInLive = () => {
    if (!session) return;
    loadReplay(
      {
        id: session.id, name: session.name, trackId: session.track_id != null ? Number(session.track_id) : undefined,
        trackLength: session.track_length ?? 0, sessionType: session.session_type,
        field: field ?? undefined, grid,
      },
      laps
        .filter(l => !l.meta.ghost && (l.meta.lap_time_ms ?? 0) > 0 && l.samples.length > 1)
        .map(l => ({
          number: l.meta.lap_number,
          timeMs: l.meta.lap_time_ms ?? 0,
          sectorsMs: [l.meta.sector1_ms ?? null, l.meta.sector2_ms ?? null, l.meta.sector3_ms ?? null],
          nickname: l.meta.nickname ?? null,
          samples: l.samples,
          sessionTimeStart: typeof l.meta.extra_data?.session_time_start === 'number' ? l.meta.extra_data.session_time_start : null,
        })),
      replaySpeed,
    );
    navigate('/');
  };

  return (
    <div className="h-full flex flex-col lg:flex-row gap-px p-px overflow-y-auto lg:overflow-hidden bg-motorsport-border">
      <ImportModal />

      {/* ── Left: sessions above, laps of the chosen session below ── */}
      <div className={`lg:w-[280px] xl:w-[300px] shrink-0 grid gap-px lg:min-h-0 auto-rows-[minmax(0,45dvh)] lg:auto-rows-auto ${session ? 'lg:grid-rows-[2fr_3fr]' : 'lg:grid-rows-1'}`}>
        <SessionList activeId={sessionId} />
        {session && (
          <LapList
            session={session}
            laps={laps}
            loading={loading}
            selected={selected}
            labels={labels}
            refused={refused}
            onToggle={toggleLap}
            onPlay={playInLive}
            onExport={exportSession}
            onDelete={deleteSession}
            onRename={renameSession}
            onRenameLap={renameLap}
          />
        )}
      </div>

      {/* ── Centre: trace over distance, then the track ── */}
      <div className={`lg:flex-1 shrink-0 lg:shrink min-w-0 grid gap-px ${selectedLaps.length > 0 ? 'grid-rows-[340px_auto_320px] lg:grid-rows-[3fr_auto_2fr]' : 'grid-rows-[200px] lg:grid-rows-1'}`}>
        <div
          ref={view.graphRef}
          className="telemetry-panel relative min-h-0 overflow-hidden cursor-crosshair"
          {...view.handlers}
        >
          {selectedLaps.length > 0 ? (
            <TelemetryGraphCanvas
              laps={graphLaps}
              visibleChannels={visibleChannels}
              zoomRange={view.zoomRange}
              effectivePosition={view.position}
              cursorLocked={view.cursorLocked}
              speedUnit={speedUnit}
            />
          ) : (
            <div className="h-full flex items-center justify-center text-[14px] font-semibold text-motorsport-muted">
              {loading ? 'Loading laps' : session ? 'Pick a lap to see its trace' : 'Pick a session to see its laps'}
            </div>
          )}
          {tooltipSample && view.pointer && selectedLaps.length > 0 && (
            <GraphTooltip
              x={view.pointer.x}
              y={view.pointer.y}
              containerRef={view.graphRef}
              distance={tooltipSample.cumulative_distance ?? 0}
              visibleChannels={visibleChannels}
              rows={selectedLaps.map((lap, i) => ({ lap: labels.short(lap.meta), color: labels.colourOf(lap.meta.id), sample: sampleAt(graphLaps[i].data, view.position) }))}
            />
          )}
        </div>

        {selectedLaps.length > 0 && (
          <>
            <div className="telemetry-panel px-2 py-1.5">
              <ZoomRangeBar total={1} zoomRange={view.zoomRange} onZoomChange={view.setZoomRange} />
            </div>
            <div className="telemetry-panel relative min-h-0 p-2">
              <TrackMapViewer laps={graphLaps} colouring={trackColouring} currentPoints={currentPoints} />
              <TrackColourControls samples={selectedLaps[0].samples} lapName={labels.name(selectedLaps[0].meta)} />
            </div>
          </>
        )}
      </div>

      {/* ── Right: the selected laps side by side, then where the time goes ── */}
      <LapAnalysisPanel
        laps={selectedLaps}
        labels={labels}
        analysis={analysis}
        field={field}
        grid={grid}
        visibleChannels={visibleChannels}
        onToggleChannel={toggleChannel}
      />
    </div>
  );
}
