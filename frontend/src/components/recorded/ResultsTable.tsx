import DriverTag from '@/components/DriverTag';
import type { GridLap, ReplayField } from '@/stores/replayStore';
import { formatTime } from '@/utils/formatters';
import { PURPLE } from '@/utils/lapLabels';

// Every car's best lap in this session, when the grid was recorded.
export default function ResultsTable({ grid, field }: { grid: GridLap[]; field: ReplayField }) {
  const byCar = new Map<number, { best: GridLap | null; count: number }>();
  for (const g of grid) {
    const row = byCar.get(g.car_index) ?? { best: null, count: 0 };
    row.count++;
    if (g.valid && g.lap_time_ms > 0 && (!row.best || g.lap_time_ms < row.best.lap_time_ms)) row.best = g;
    byCar.set(g.car_index, row);
  }
  const rows = [...byCar.entries()]
    .map(([carIndex, r]) => ({ carIndex, ...r, who: field.participants.find(p => p.index === carIndex) }))
    .sort((a, b) => (a.best?.lap_time_ms ?? Infinity) - (b.best?.lap_time_ms ?? Infinity));
  const fastest = rows[0]?.best?.lap_time_ms ?? null;
  return (
    <div className="px-3 py-3 flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className="eng-label">Results</span>
        <span className="text-[12px] text-motorsport-muted font-semibold">best lap per driver</span>
      </div>
      <table className="w-full border-collapse">
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.carIndex} className="border-t border-motorsport-border/50">
              <td className="font-telemetry text-[12px] tabular-nums text-motorsport-muted py-[3px] w-6">{i + 1}</td>
              <td className="py-[3px] w-10"><DriverTag name={r.who?.name ?? `Car ${r.carIndex + 1}`} teamId={r.who?.team_id} size="sm" /></td>
              <td className={`text-[13px] font-bold tracking-wide py-[3px] truncate ${r.carIndex === field.playerCarIndex ? 'text-motorsport-orange' : 'text-motorsport-text'}`}>
                {r.who?.name ?? `Car ${r.carIndex + 1}`}
              </td>
              <td className="text-right font-telemetry text-[13px] tabular-nums py-[3px]" style={{ color: r.best && r.best.lap_time_ms === fastest ? PURPLE : '#E8EEF4' }}>
                {r.best ? formatTime(r.best.lap_time_ms) : '--:--.---'}
              </td>
              <td className="text-right font-telemetry text-[12px] tabular-nums text-motorsport-muted py-[3px] w-8">{r.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
