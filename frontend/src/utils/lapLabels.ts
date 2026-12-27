import type { ImportedLap } from '@/types/telemetry';
import type { TelemetryPoint } from '@/utils/telemetryAdapter';
import { formatTime } from '@/utils/formatters';

export const PURPLE = '#B388FF';
// The time-trial rival's colour in lists and cards: apart from the lap palette and from orange.
export const RIVAL_BLUE = '#4D8BFF';

// Lap colours stay clear of the channel colours and of orange (selection).
export const LAP_COLORS = ['#00D4FF', '#00E85A', '#FFD000', '#FF2044', '#B388FF', '#FF8AD8'];
export const UNSELECTED = '#9AACBE';
export const MAX_SELECTED = LAP_COLORS.length;

export interface LoadedLap {
  meta: ImportedLap;
  samples: TelemetryPoint[];
}

/** How laps are named and coloured, given what is loaded and selected. */
export interface LapLabels {
  colourOf: (id: string) => string;
  isRival: (meta: ImportedLap) => boolean;
  name: (meta: ImportedLap) => string;
  short: (meta: ImportedLap) => string;
}

export function lapTime(ms?: number): string {
  return ms && ms > 0 ? formatTime(ms) : '--:--.---';
}

export function sectorTime(ms?: number): string {
  return ms && ms > 0 ? formatTime(ms).replace(/^0:/, '') : '--.---';
}

// Time-trial ghosts carry no name, only a slot and a lap time. The slot with the
// fastest lap is the rival; any other slot is one of your own laps replaying.
function ghostNames(laps: LoadedLap[]): Map<string, 'Rival' | 'Ghost'> {
  const ghosts = laps.filter(l => l.meta.ghost);
  const fastest = [...ghosts].sort((a, b) => (a.meta.lap_time_ms ?? 0) - (b.meta.lap_time_ms ?? 0))[0];
  const rivalSlot = fastest?.meta.ghost?.car_index;
  return new Map(ghosts.map(l => [l.meta.id, l.meta.ghost?.car_index === rivalSlot ? 'Rival' : 'Ghost']));
}

export function lapLabels(laps: LoadedLap[], selected: string[]): LapLabels {
  const ghosts = ghostNames(laps);
  const isRival = (meta: ImportedLap) => ghosts.get(meta.id) === 'Rival';
  return {
    isRival,
    colourOf: id => LAP_COLORS[selected.indexOf(id)] ?? UNSELECTED,
    name: meta => (meta.ghost ? ghosts.get(meta.id) ?? 'Ghost' : `Lap ${meta.lap_number}`),
    short: meta => (meta.ghost ? (isRival(meta) ? 'RIV' : 'GHO') : `L${meta.lap_number}`),
  };
}
