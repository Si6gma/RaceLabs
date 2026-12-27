import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, Pencil, Upload } from 'lucide-react';
import { useTelemetryStore } from '@/stores/telemetryStore';
import { API_URL, apiFetch } from '@/utils/api';
import { formatTime } from '@/utils/formatters';
import { pressable } from '@/utils/pressable';
import { groupWeeks, sessionDate, sessionIsPartial, weekDate } from '@/utils/raceWeeks';

// Every recorded and imported session, folded into race weeks.
export default function SessionList({ activeId }: { activeId?: string }) {
  const navigate = useNavigate();
  const importedSessions = useTelemetryStore(s => s.importedSessions);
  const setImportModalOpen = useTelemetryStore(s => s.setImportModalOpen);

  const [query, setQuery] = useState('');
  const [weekNames, setWeekNames] = useState<Record<string, string>>({});
  const [weekRenaming, setWeekRenaming] = useState<{ key: string; value: string } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  // Week nicknames live in the backend's alias store, keyed by the week key.
  useEffect(() => {
    fetch(`${API_URL}/api/tracks/aliases`).then(r => r.json()).then(d => setWeekNames(d.aliases ?? {})).catch(() => {});
  }, []);

  const renameWeek = async (key: string, name: string) => {
    setWeekRenaming(null);
    const value = name.trim();
    if (value === (weekNames[key] ?? '')) return;
    const res = await apiFetch(`${API_URL}/api/tracks/${encodeURIComponent(key)}/alias`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: value }),
    }).catch(() => null);
    if (res?.ok) setWeekNames((await res.json()).aliases ?? {});
  };

  const toggleWeek = (key: string) => setCollapsed(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const weeks = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = groupWeeks(importedSessions);
    if (!q) return all;
    return all
      .map(w => ({
        ...w,
        sessions: w.sessions.filter(s => `${weekNames[w.key] ?? ''} ${s.name} ${s.track} ${s.session_type}`.toLowerCase().includes(q)),
      }))
      .filter(w => w.sessions.length > 0);
  }, [importedSessions, query, weekNames]);

  return (
    <div className="telemetry-panel flex flex-col min-h-0 overflow-hidden">
      <div className="flex items-center gap-2 px-3 h-10 border-b border-motorsport-border shrink-0">
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search sessions"
          aria-label="Search sessions"
          className="flex-1 min-w-0 bg-transparent text-[14px] text-motorsport-text placeholder:text-motorsport-dim focus:outline-none"
        />
        <button
          onClick={() => setImportModalOpen(true)}
          title="Import a CSV export"
          className="flex items-center gap-1.5 px-2 h-7 border border-motorsport-border text-[12px] font-bold tracking-wide uppercase text-motorsport-muted hover:text-motorsport-text hover:border-motorsport-border-strong transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
          CSV
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {weeks.length === 0 && (
          <div className="px-3 py-6 text-[13px] text-motorsport-muted leading-relaxed">
            {importedSessions.length === 0
              ? 'No sessions yet. Press REC on the live page while driving, or import a CSV.'
              : 'Nothing matches that search.'}
          </div>
        )}
        {weeks.map(w => {
          const open = !collapsed.has(w.key);
          const anyPartial = w.sessions.some(sessionIsPartial);
          const editing = weekRenaming?.key === w.key;
          const title = weekNames[w.key] || `${w.track} · ${weekDate(w.start)}`;
          return (
            <div key={w.key} className="border-b border-motorsport-border">
              {/* Week: click to fold, double-click to name */}
              <div
                {...pressable(() => { if (!editing) toggleWeek(w.key); })}
                aria-expanded={open}
                onDoubleClick={() => setWeekRenaming({ key: w.key, value: weekNames[w.key] ?? '' })}
                title="Click to fold, double-click to name this race week"
                className="group flex items-center gap-2 px-3 h-10 cursor-pointer bg-motorsport-dark hover:bg-motorsport-surface transition-colors"
              >
                <ChevronDown className={`w-4 h-4 -ml-1 text-motorsport-muted shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} />
                {editing ? (
                  <input
                    autoFocus
                    value={weekRenaming.value}
                    maxLength={80}
                    placeholder={`${w.track} · ${weekDate(w.start)}`}
                    onClick={e => e.stopPropagation()}
                    onChange={e => setWeekRenaming({ key: w.key, value: e.target.value })}
                    onBlur={e => renameWeek(w.key, e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') renameWeek(w.key, (e.target as HTMLInputElement).value);
                      if (e.key === 'Escape') setWeekRenaming(null);
                    }}
                    className="flex-1 min-w-0 bg-motorsport-panel border border-motorsport-border-strong px-2 h-7 text-[14px] font-bold text-motorsport-text focus:outline-none focus:border-motorsport-orange"
                  />
                ) : (
                  <span className="flex-1 min-w-0 flex items-baseline gap-2">
                    <span className="text-[15px] font-bold tracking-wide text-motorsport-text truncate">{title}</span>
                    {weekNames[w.key] && <span className="text-[12px] text-motorsport-muted font-semibold truncate">{w.track}</span>}
                  </span>
                )}
                {!editing && (
                  <button
                    onClick={e => { e.stopPropagation(); setWeekRenaming({ key: w.key, value: weekNames[w.key] ?? '' }); }}
                    title="Name this race week"
                    aria-label="Name this race week"
                    className="icon-btn row-action"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
                <span className="text-[12px] text-motorsport-muted font-semibold shrink-0">
                  {anyPartial && <span className="text-motorsport-yellow mr-2">partial</span>}
                  {w.sessions.length} session{w.sessions.length === 1 ? '' : 's'}
                </span>
              </div>
              {open && w.sessions.map(s => {
                const active = s.id === activeId;
                const partial = sessionIsPartial(s);
                return (
                  <button
                    key={s.id}
                    onClick={() => navigate(`/recorded/${s.id}`)}
                    className={`w-full text-left pl-7 pr-3 py-2 border-l-2 border-t border-t-motorsport-border/50 transition-colors ${
                      active ? 'border-l-motorsport-orange bg-motorsport-orange/[0.07]' : 'border-l-transparent hover:bg-motorsport-surface'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 h-5 inline-flex items-center border border-motorsport-border-strong text-[11px] font-bold tracking-wide uppercase text-motorsport-text shrink-0">
                          {s.session_type}
                        </span>
                        <span className="text-[14px] font-bold tracking-wide text-motorsport-text truncate">{s.name}</span>
                      </span>
                      <span className="font-telemetry text-[13px] tabular-nums text-motorsport-purple shrink-0">
                        {s.best_lap_time_ms ? formatTime(s.best_lap_time_ms) : ''}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2 mt-1 text-[12px] text-motorsport-muted">
                      <span className="truncate">
                        {s.lap_count} lap{s.lap_count === 1 ? '' : 's'}
                        {partial && <span className="text-motorsport-yellow font-semibold ml-1.5">partial · {s.lap_count} of {Number(s.extra_data?.total_laps)}</span>}
                        <span className="mx-1.5">·</span>
                        {s.source === 'live' ? 'recorded' : 'csv'}
                      </span>
                      <span className="font-telemetry tabular-nums shrink-0">{sessionDate(s.created_at)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
