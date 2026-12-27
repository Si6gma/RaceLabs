import type { ImportedSession } from '@/types/telemetry';

// Sessions on the same circuit closer together than this belong to one race week.
const WEEK_GAP_MS = 8 * 60 * 60 * 1000;
// The order a weekend runs in, for listing sessions inside a week.
const TYPE_ORDER = ['P1', 'P2', 'P3', 'Short P', 'Q1', 'Q2', 'Q3', 'Short Q', 'One-Shot Q', 'Race', 'Race 2', 'Race 3', 'Time Trial'];

export interface Week {
  key: string;
  track: string;
  start: string;
  sessions: ImportedSession[];
}

export function groupWeeks(sessions: ImportedSession[]): Week[] {
  const asc = [...sessions].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const weeks: Week[] = [];
  for (const s of asc) {
    const last = weeks[weeks.length - 1];
    const prev = last?.sessions[last.sessions.length - 1];
    const sameWeek = prev && last.track === s.track
      && new Date(s.created_at).getTime() - new Date(prev.created_at).getTime() < WEEK_GAP_MS;
    if (sameWeek) last.sessions.push(s);
    else weeks.push({ key: `week:${s.track_id ?? s.track}:${s.created_at.slice(0, 16)}`, track: s.track, start: s.created_at, sessions: [s] });
  }
  const rank = (t: string) => { const i = TYPE_ORDER.indexOf(t); return i < 0 ? TYPE_ORDER.length : i; };
  for (const w of weeks) w.sessions.sort((a, b) => rank(a.session_type) - rank(b.session_type) || a.created_at.localeCompare(b.created_at));
  return weeks.reverse();
}

// A race that stopped before its last lap, or a session we only caught part of.
export function sessionIsPartial(s: ImportedSession): boolean {
  const planned = Number(s.extra_data?.total_laps ?? 0);
  return s.source === 'live' && s.session_type.startsWith('Race') && planned > 0 && s.lap_count < planned;
}

export function weekDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function sessionDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ' +
    d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
