import { channelsIn } from '@/components/TelemetryGraphCanvas';
import { useSettings } from '@/stores/settingsStore';
import type { TelemetryPoint } from '@/utils/telemetryAdapter';

interface TooltipRow { lap: string; color: string; sample: TelemetryPoint | null }

// Hover readout for the trace.
export default function GraphTooltip({
  x, y, containerRef, distance, visibleChannels, rows,
}: {
  x: number; y: number; containerRef: React.RefObject<HTMLDivElement | null>;
  distance: number; visibleChannels: Set<string>; rows: TooltipRow[];
}) {
  const W = 200;
  const OFFSET = 14;
  const speedUnit = useSettings(s => s.speedUnit);
  const channels = channelsIn(speedUnit).filter(c => visibleChannels.has(c.key as string));
  const estH = 40 + channels.length * (18 + rows.length * 16);
  const cw = containerRef.current?.clientWidth ?? 600;
  const chh = containerRef.current?.clientHeight ?? 400;
  const left = x + OFFSET + W > cw ? x - OFFSET - W : x + OFFSET;
  const top = Math.max(8, Math.min(chh - estH - 8, y - estH / 2));
  const distLabel = distance >= 1000 ? `${(distance / 1000).toFixed(2)} km` : `${Math.round(distance)} m`;

  return (
    <div
      className="absolute pointer-events-none z-20 border border-motorsport-border-strong bg-motorsport-panel/95 shadow-panel-lg px-3 py-2.5"
      style={{ left, top, width: W }}
    >
      <div className="font-telemetry text-[12px] tabular-nums text-motorsport-muted pb-1.5 mb-1.5 border-b border-motorsport-border">{distLabel}</div>
      <div className="flex flex-col gap-2">
        {channels.map(ch => (
          <div key={ch.key as string} className="flex flex-col gap-1">
            <span className="text-[12px] font-semibold" style={{ color: ch.color }}>{ch.label}</span>
            {rows.map(r => {
              const raw = r.sample ? (r.sample[ch.key] as number) : null;
              const value = raw == null ? null : ch.transform ? ch.transform(raw) : raw;
              return (
                <div key={r.lap} className="flex items-baseline justify-between gap-2">
                  <span className="text-[12px] font-semibold" style={{ color: r.color }}>{r.lap}</span>
                  <span className="font-telemetry text-[13px] tabular-nums text-motorsport-text">
                    {value == null ? '--' : `${value.toFixed(ch.decimals)}${ch.unit}`}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
