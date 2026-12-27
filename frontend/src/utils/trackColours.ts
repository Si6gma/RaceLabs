import type { TelemetryPoint } from '@/utils/telemetryAdapter';

export type TrackColouring = 'laps' | 'pedals' | 'speed';

type Rgb = [number, number, number];

// Pedal colours match the throttle and brake traces.
const COASTING: Rgb = [71, 85, 105];
const THROTTLE: Rgb = [74, 222, 128];
const BRAKE: Rgb = [248, 60, 60];
const SPEED_STOPS: Rgb[] = [[91, 63, 214], [34, 211, 238], [255, 226, 77]];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
};
const css = (c: Rgb) => `rgb(${c.map(Math.round).join(',')})`;
const gradient = (stops: Rgb[]) => `linear-gradient(to right, ${stops.map(css).join(', ')})`;

export const PEDAL_GRADIENT = gradient([BRAKE, COASTING, THROTTLE]);
export const SPEED_GRADIENT = gradient(SPEED_STOPS);

export function speedRange(samples: TelemetryPoint[]): [number, number] {
  return samples.reduce<[number, number]>(
    ([lo, hi], s) => [Math.min(lo, s.speed_kmh), Math.max(hi, s.speed_kmh)],
    [Infinity, -Infinity],
  );
}

/** One colour per sample: how hard each pedal is pressed, or speed between the lap's slowest and fastest. */
export function trackColours(samples: TelemetryPoint[], colouring: Exclude<TrackColouring, 'laps'>): string[] {
  if (colouring === 'pedals') {
    return samples.map(s => css(mix(mix(COASTING, THROTTLE, s.throttle), BRAKE, s.brake)));
  }
  const [slowest, fastest] = speedRange(samples);
  const [low, middle, high] = SPEED_STOPS;
  return samples.map(s => {
    const t = ((s.speed_kmh - slowest) / (fastest - slowest || 1)) * 2;
    return css(t < 1 ? mix(low, middle, t) : mix(middle, high, t - 1));
  });
}
