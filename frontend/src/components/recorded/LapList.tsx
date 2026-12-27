import { useEffect, useState } from 'react';
import { Download, Pencil, Play, Trash2 } from 'lucide-react';
import type { RecordedSession } from '@/hooks/useRecordedSession';
import { pressable } from '@/utils/pressable';
import { formatSectorTime, formatTime } from '@/utils/formatters';
import { PURPLE, RIVAL_BLUE, type LapLabels, type LoadedLap } from '@/utils/lapLabels';

interface Props {
  session: RecordedSession;
  laps: LoadedLap[];
  loading: boolean;
  selected: string[];
  labels: LapLabels;
  /** Why the last change was not made, shown for a moment. */
  refused: string | null;
  onToggle: (lapId: string) => void;
  onPlay: () => void;
  onExport: () => void;
  onDelete: () => void;
  onRename: (name: string) => void;
  onRenameLap: (lapId: string, nickname: string) => void;
}

// The chosen session: its actions, and its laps to pick for comparison.
export default function LapList({
  session, laps, loading, selected, labels, refused, onToggle, onPlay, onExport, onDelete, onRename, onRenameLap,
}: Props) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [lapRenaming, setLapRenaming] = useState<{ id: string; value: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => { setConfirmDelete(false); setRenaming(null); setLapRenaming(null); }, [session.id]);

  const submitName = (name: string) => { setRenaming(null); onRename(name); };
  const submitLapName = (id: string, nickname: string) => { setLapRenaming(null); onRenameLap(id, nickname); };
  const clickDelete = () => { if (confirmDelete) onDelete(); else setConfirmDelete(true); };

  return (
    <div className="telemetry-panel flex flex-col min-h-0 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 h-10 border-b border-motorsport-border shrink-0">
        {renaming != null ? (
          <input
            autoFocus
            value={renaming}
            maxLength={80}
            onChange={e => setRenaming(e.target.value)}
            onBlur={e => submitName(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') submitName((e.target as HTMLInputElement).value);
              if (e.key === 'Escape') setRenaming(null);
            }}
            className="flex-1 min-w-0 bg-motorsport-dark border border-motorsport-border-strong px-2 h-7 text-[14px] font-bold text-motorsport-text focus:outline-none focus:border-motorsport-orange"
          />
        ) : (
          <button
            onClick={() => setRenaming(session.name)}
            title="Click to rename this session"
            className="text-[15px] font-bold tracking-wide text-motorsport-text truncate text-left hover:text-motorsport-orange transition-colors"
          >
            {session.name}
          </button>
        )}
        <div className="flex items-center gap-1 shrink-0">
          {refused && <span className="text-[12px] font-bold text-motorsport-red mr-1">{refused}</span>}
          <button
            onClick={onPlay}
            disabled={loading || laps.length === 0}
            title="Play this session on the live page"
            className="flex items-center gap-1.5 px-2 h-7 border border-motorsport-purple/60 text-[12px] font-bold tracking-wide uppercase text-motorsport-purple hover:bg-motorsport-purple/15 disabled:opacity-40 transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            Play
          </button>
          <button onClick={onExport} title="Export CSV" aria-label="Export CSV" className="icon-btn"><Download className="w-4 h-4" /></button>
          <button
            onClick={clickDelete}
            onBlur={() => setConfirmDelete(false)}
            title={confirmDelete ? 'Click again to delete' : 'Delete session'}
            aria-label={confirmDelete ? 'Click again to delete' : 'Delete session'}
            className={`icon-btn flex items-center gap-1 ${confirmDelete ? 'text-motorsport-red hover:text-motorsport-red' : ''}`}
          >
            <Trash2 className="w-4 h-4" />
            {confirmDelete && <span className="text-[12px] font-bold">Delete?</span>}
          </button>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {loading && <div className="px-3 py-4 text-[13px] text-motorsport-muted">Loading laps</div>}
        {!loading && laps.length === 0 && (
          <div className="px-3 py-4 text-[13px] text-motorsport-muted">No completed laps in this session.</div>
        )}
        {laps.map(({ meta }) => {
          const on = selected.includes(meta.id);
          const colour = on ? labels.colourOf(meta.id) : undefined;
          const isBest = !meta.ghost && session.best_lap_time_ms != null && meta.lap_time_ms === session.best_lap_time_ms;
          const rival = labels.isRival(meta);
          const editing = lapRenaming?.id === meta.id;
          return (
            <div
              key={meta.id}
              {...pressable(() => { if (!editing) onToggle(meta.id); })}
              aria-pressed={on}
              onDoubleClick={() => setLapRenaming({ id: meta.id, value: meta.nickname ?? '' })}
              title="Click to compare, double-click to name this lap"
              className={`group w-full flex items-center gap-3 px-3 h-12 border-l-2 border-b border-b-motorsport-border/60 text-left cursor-pointer transition-colors ${
                on ? 'bg-motorsport-surface' : 'hover:bg-motorsport-surface/60'
              }`}
              style={{ borderLeftColor: colour ?? 'transparent' }}
            >
              <span className="font-telemetry text-[13px] tabular-nums w-6 shrink-0" style={{ color: rival ? RIVAL_BLUE : '#9AACBE' }}>
                {meta.ghost ? (rival ? 'R' : 'G') : meta.lap_number}
              </span>
              <span className="flex flex-col gap-1 min-w-0">
                <span
                  className={`font-telemetry text-[16px] font-semibold tabular-nums leading-none ${meta.valid ? '' : 'line-through'}`}
                  style={{ color: isBest ? PURPLE : meta.valid ? '#E8EEF4' : '#9AACBE' }}
                >
                  {formatTime(meta.lap_time_ms)}
                </span>
                {!!(meta.sector1_ms || meta.sector2_ms || meta.sector3_ms) && (
                  <span className="font-telemetry text-[12px] tabular-nums leading-none text-motorsport-muted">
                    {[meta.sector1_ms, meta.sector2_ms, meta.sector3_ms].map(formatSectorTime).join('  ')}
                  </span>
                )}
              </span>
              {editing ? (
                <input
                  autoFocus
                  value={lapRenaming.value}
                  maxLength={40}
                  placeholder="name this lap"
                  onClick={e => e.stopPropagation()}
                  onChange={e => setLapRenaming({ id: meta.id, value: e.target.value })}
                  onBlur={e => submitLapName(meta.id, e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') submitLapName(meta.id, (e.target as HTMLInputElement).value);
                    if (e.key === 'Escape') setLapRenaming(null);
                  }}
                  className="ml-auto w-[120px] bg-motorsport-dark border border-motorsport-border-strong px-2 h-7 text-[12px] text-motorsport-text focus:outline-none focus:border-motorsport-orange"
                />
              ) : (
                <span className="ml-auto flex items-center gap-1.5 text-[12px] text-motorsport-muted shrink-0 min-w-0">
                  {meta.nickname && <span className="font-semibold text-motorsport-text truncate max-w-[110px]">{meta.nickname}</span>}
                  {meta.ghost && <span className="font-semibold" style={{ color: rival ? RIVAL_BLUE : '#9AACBE' }}>{labels.name(meta)}</span>}
                  {!meta.valid && <span className="text-motorsport-red font-semibold">invalid</span>}
                  {meta.partial && <span>partial</span>}
                  {meta.pit_lap && <span>pit</span>}
                  <button
                    onClick={e => { e.stopPropagation(); setLapRenaming({ id: meta.id, value: meta.nickname ?? '' }); }}
                    title="Name this lap"
                    aria-label="Name this lap"
                    className="icon-btn row-action"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
