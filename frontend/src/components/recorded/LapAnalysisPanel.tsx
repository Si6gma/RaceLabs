import { CHANNELS } from '@/components/TelemetryGraphCanvas';
import { speedLabel, speedValue, useSettings } from '@/stores/settingsStore';
import type { LapAnalysis } from '@/utils/lapAnalysis';
import { MAX_SELECTED, PURPLE, RIVAL_BLUE, lapTime, type LapLabels, type LoadedLap } from '@/utils/lapLabels';
import { formatTime } from '@/utils/formatters';
import type { GridLap, ReplayField } from '@/stores/replayStore';
import ResultsTable from './ResultsTable';

interface CompareProps {
  laps: LoadedLap[];
  labels: LapLabels;
  analysis: LapAnalysis;
}

interface Props extends Omit<CompareProps, 'analysis'> {
  analysis: LapAnalysis | null;
  field: ReplayField | null;
  grid: GridLap[];
  visibleChannels: Set<string>;
  onToggleChannel: (key: string) => void;
}

// The selected laps side by side, then where the time goes.
export default function LapAnalysisPanel({ laps, labels, analysis, field, grid, visibleChannels, onToggleChannel }: Props) {
  const speedUnit = useSettings(s => s.speedUnit);
  const times = laps.map(l => l.meta.lap_time_ms ?? 0).filter(t => t > 0);
  const fastestSelectedMs = times.length ? Math.min(...times) : null;

  return (
    <div className="lg:w-[320px] xl:w-[360px] shrink-0 telemetry-panel flex flex-col lg:min-h-0 lg:overflow-hidden">
      <div className="flex-1 min-h-0 lg:overflow-y-auto divide-y divide-motorsport-border">
        {laps.length === 0 && (
          <div className="px-3 py-6 text-[13px] text-motorsport-muted leading-relaxed">
            Select up to {MAX_SELECTED} laps to overlay them. The first lap picked is the reference every other lap is measured against.
          </div>
        )}

        {/* Lap cards: time, delta to the fastest, and how the lap was driven */}
        {laps.map(({ meta }, i) => {
          const ms = meta.lap_time_ms ?? 0;
          const delta = fastestSelectedMs != null && ms > 0 ? ms - fastestSelectedMs : null;
          const stats = analysis?.perLap[i]?.stats;
          return (
            <div key={meta.id} className="px-3 py-3 flex flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <span className="flex items-baseline gap-2">
                  <span className="w-2.5 h-2.5 inline-block translate-y-px" style={{ backgroundColor: labels.colourOf(meta.id) }} />
                  <span className="text-[14px] font-bold tracking-wide" style={{ color: labels.isRival(meta) ? RIVAL_BLUE : '#E8EEF4' }}>{labels.name(meta)}</span>
                  {i === 0 && <span className="text-[12px] text-motorsport-muted font-semibold">reference</span>}
                </span>
                <span className="flex items-baseline gap-3">
                  <span className="font-telemetry text-[13px] tabular-nums leading-none" style={{ color: delta == null ? '#7689A0' : delta === 0 ? PURPLE : '#FF2044' }}>
                    {delta == null ? '' : delta === 0 ? 'fastest' : `+${(delta / 1000).toFixed(3)}`}
                  </span>
                  <span className={`font-telemetry text-[20px] font-bold tabular-nums leading-none ${meta.valid ? 'text-motorsport-text' : 'text-motorsport-muted line-through'}`}>
                    {lapTime(meta.lap_time_ms)}
                  </span>
                </span>
              </div>
              {stats && (
                <div className="grid grid-cols-4 gap-2">
                  <Stat label="Flat out" value={`${stats.fullThrottlePct.toFixed(0)}%`} />
                  <Stat label="Braking" value={`${stats.brakingPct.toFixed(0)}%`} />
                  <Stat label="Coasting" value={`${stats.coastingPct.toFixed(0)}%`} />
                  <Stat label={`Top ${speedLabel(speedUnit)}`} value={meta.max_speed > 0 ? speedValue(meta.max_speed, speedUnit).toFixed(0) : '--'} />
                </div>
              )}
            </div>
          );
        })}
        {analysis && <SegmentsTable laps={laps} labels={labels} analysis={analysis} />}
        {grid.length > 0 && field && <ResultsTable grid={grid} field={field} />}
        {analysis && analysis.corners.length > 0 && <CornersTable laps={laps} labels={labels} analysis={analysis} />}
      </div>

      {/* Channels drawn on the trace */}
      <div className="shrink-0 border-t border-motorsport-border p-3 flex flex-wrap gap-1.5">
        {CHANNELS.map(ch => {
          const on = visibleChannels.has(ch.key as string);
          return (
            <button
              key={ch.key as string}
              onClick={() => onToggleChannel(ch.key as string)}
              aria-pressed={on}
              className="px-2 h-7 border text-[12px] font-bold tracking-wide uppercase transition-colors"
              style={{
                borderColor: on ? ch.color : '#2A3745',
                color:       on ? ch.color : '#9AACBE',
                backgroundColor: on ? `${ch.color}1A` : 'transparent',
              }}
            >
              {ch.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// The lap in equal slices, fastest per slice in purple.
function SegmentsTable({ laps, labels, analysis }: CompareProps) {
  const segmentCount = analysis.perLap[0].segments.length;
  const best = Array.from({ length: segmentCount }, (_, k) => {
    const times = analysis.perLap.map(p => p.segments[k]).filter((t): t is number => t != null);
    return times.length ? Math.min(...times) : null;
  });
  const ideal = best.every((t): t is number => t != null) ? best.reduce((a, t) => a + t, 0) : null;

  return (
    <div className="px-3 py-3 flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className="eng-label">Segments</span>
        <span className="text-[12px] text-motorsport-muted font-semibold">seconds, fastest in purple</span>
      </div>
      <table className="w-full table-fixed border-collapse">
        <thead>
          <tr>
            <th className="text-left font-telemetry text-[11px] font-semibold text-motorsport-muted pb-1 w-6">#</th>
            {laps.map(l => (
              <th key={l.meta.id} className="text-right font-telemetry text-[11px] font-semibold pb-1" style={{ color: labels.colourOf(l.meta.id) }}>{labels.short(l.meta)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {best.map((bestTime, k) => (
            <tr key={k} className="border-t border-motorsport-border/50">
              <td className="font-telemetry text-[12px] tabular-nums text-motorsport-muted py-[3px]">{k + 1}</td>
              {analysis.perLap.map(p => {
                const t = p.segments[k];
                return (
                  <td key={p.id} className="text-right font-telemetry text-[13px] tabular-nums py-[3px]" style={{ color: t == null ? '#7689A0' : t === bestTime ? PURPLE : '#E8EEF4' }}>
                    {t == null ? '--' : t.toFixed(2)}
                  </td>
                );
              })}
            </tr>
          ))}
          {laps.length >= 2 && (
            <tr className="border-t border-motorsport-border-strong">
              <td className="text-[12px] font-semibold text-motorsport-muted py-1.5 whitespace-nowrap" colSpan={laps.length - 1}>Theoretical best</td>
              <td colSpan={2} className="text-right font-telemetry text-[13px] font-semibold tabular-nums py-1.5" style={{ color: PURPLE }}>
                {ideal == null ? '--' : formatTime(Math.round(ideal * 1000))}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// Corners on the reference lap: minimum speed and braking point per lap.
function CornersTable({ laps, labels, analysis }: CompareProps) {
  const speedUnit = useSettings(s => s.speedUnit);
  return (
    <div className="px-3 py-3 flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className="eng-label">Corners</span>
        <span className="text-[12px] text-motorsport-muted font-semibold">min {speedLabel(speedUnit)} · brake point m</span>
      </div>
      <table className="w-full table-fixed border-collapse">
        <thead>
          <tr>
            <th className="text-left font-telemetry text-[11px] font-semibold text-motorsport-muted pb-1 w-14">at</th>
            {laps.map(l => (
              <th key={l.meta.id} className="text-right font-telemetry text-[11px] font-semibold pb-1" style={{ color: labels.colourOf(l.meta.id) }}>{labels.short(l.meta)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {analysis.corners.map((c, k) => {
            const rows = analysis.perLap.map(p => p.corners[k]);
            const fastest = Math.max(...rows.map(r => r.minSpeed));
            const refBrake = rows[0]?.brakeOn ?? null;
            return (
              <tr key={k} className="border-t border-motorsport-border/50 align-top">
                <td className="font-telemetry text-[12px] tabular-nums text-motorsport-muted py-[3px] whitespace-nowrap">
                  {c.distance >= 1000 ? `${(c.distance / 1000).toFixed(2)} km` : `${Math.round(c.distance)} m`}
                </td>
                {rows.map((r, i) => {
                  const brakeDiff = r.brakeOn != null && refBrake != null && i > 0 ? r.brakeOn - refBrake : null;
                  return (
                    <td key={i} className="text-right py-[3px]">
                      <span className="font-telemetry text-[13px] tabular-nums block" style={{ color: r.minSpeed === fastest ? PURPLE : '#E8EEF4' }}>
                        {speedValue(r.minSpeed, speedUnit).toFixed(0)}
                      </span>
                      <span className="font-telemetry text-[11px] tabular-nums block" style={{ color: brakeDiff == null ? '#7689A0' : brakeDiff > 0 ? '#00E85A' : '#FF2044' }}>
                        {r.brakeOn == null ? '--' : i === 0 ? `${Math.round(r.brakeOn)}` : `${brakeDiff! >= 0 ? '+' : ''}${Math.round(brakeDiff!)}`}
                      </span>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <span className="text-[12px] text-motorsport-muted leading-snug">
        Brake point is metres from the start line on the reference lap; other laps show how much later (+) or earlier (-) they braked.
      </span>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 min-w-0">
      <span className="eng-label truncate">{label}</span>
      <span className="font-telemetry text-[14px] tabular-nums leading-none text-motorsport-text">{value}</span>
    </div>
  );
}
