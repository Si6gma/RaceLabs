import { speedLabel, speedValue, useSettings } from '@/stores/settingsStore';
import type { TelemetryPoint } from '@/utils/telemetryAdapter';
import { PEDAL_GRADIENT, SPEED_GRADIENT, speedRange, type TrackColouring } from '@/utils/trackColours';

const OPTIONS: Array<{ key: TrackColouring; label: string }> = [
  { key: 'pedals', label: 'Pedals' },
  { key: 'speed', label: 'Speed' },
  { key: 'laps', label: 'Laps' },
];

interface Props {
  /** The lap the colours are read from: the reference lap. */
  samples: TelemetryPoint[];
  lapName: string;
}

// What the line on the track map is coloured by, and what the colours mean.
export default function TrackColourControls({ samples, lapName }: Props) {
  const colouring = useSettings(s => s.trackColouring);
  const speedUnit = useSettings(s => s.speedUnit);
  const set = useSettings(s => s.set);
  const [slowest, fastest] = speedRange(samples);

  return (
    <>
      <div className="absolute top-2 left-2 flex border border-motorsport-border bg-motorsport-panel">
        {OPTIONS.map(({ key, label }) => (
          <button
            key={key}
            onClick={() => set('trackColouring', key)}
            aria-pressed={colouring === key}
            className={`px-2 h-7 text-[12px] font-bold tracking-wide uppercase border-r last:border-r-0 border-motorsport-border transition-colors ${
              colouring === key ? 'bg-motorsport-surface-2 text-motorsport-text' : 'text-motorsport-muted hover:text-motorsport-text'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {colouring !== 'laps' && samples.length > 0 && (
        <div className="absolute bottom-2 left-2 w-[170px] pointer-events-none text-[12px] text-motorsport-muted">
          <div className="mb-1">{lapName}</div>
          <div className="h-1.5" style={{ background: colouring === 'pedals' ? PEDAL_GRADIENT : SPEED_GRADIENT }} />
          <div className="flex justify-between mt-0.5">
            {colouring === 'pedals'
              ? <><span>Brake</span><span>Coast</span><span>Throttle</span></>
              : <><span>{speedValue(slowest, speedUnit).toFixed(0)}</span><span>{speedValue(fastest, speedUnit).toFixed(0)} {speedLabel(speedUnit)}</span></>}
          </div>
        </div>
      )}
    </>
  );
}
