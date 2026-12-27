import { useRef } from 'react';

interface Props {
  /** Visible part of the lap, as fractions from 0 to 1. */
  zoomRange: [number, number];
  onZoomChange: (r: [number, number]) => void;
}

export default function ZoomRangeBar({ zoomRange, onZoomChange }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragging = useRef<'left' | 'right' | 'mid' | null>(null);
  const dragStart = useRef({ x: 0, zoomRange: [0, 1] as [number, number] });

  const [zStart, zEnd] = zoomRange;
  const leftPct = zStart * 100;
  const rightPct = zEnd * 100;
  const isFullRange = zStart === 0 && zEnd === 1;

  const getT = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const startDrag = (e: React.PointerEvent, which: 'left' | 'right' | 'mid') => {
    e.preventDefault();
    e.stopPropagation();
    dragging.current = which;
    dragStart.current = { x: e.clientX, zoomRange: [...zoomRange] as [number, number] };

    const onMove = (ev: PointerEvent) => {
      if (!dragging.current) return;
      const [ds, de] = dragStart.current.zoomRange;
      const span = de - ds;

      if (dragging.current === 'left') {
        const t = getT(ev.clientX);
        onZoomChange([Math.min(t, de - 0.02), de]);
      } else if (dragging.current === 'right') {
        const t = getT(ev.clientX);
        onZoomChange([ds, Math.max(t, ds + 0.02)]);
      } else {
        const rect = trackRef.current?.getBoundingClientRect();
        if (!rect) return;
        const dx = (ev.clientX - dragStart.current.x) / rect.width;
        let ns = ds + dx;
        let ne = de + dx;
        if (ns < 0) { ns = 0; ne = span; }
        if (ne > 1) { ne = 1; ns = 1 - span; }
        onZoomChange([ns, ne]);
      }
    };
    const onUp = () => {
      dragging.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleTrackClick = (e: React.MouseEvent) => {
    if (dragging.current) return;
    const t = getT(e.clientX);
    const span = zEnd - zStart;
    let ns = t - span / 2;
    let ne = t + span / 2;
    if (ns < 0) { ns = 0; ne = span; }
    if (ne > 1) { ne = 1; ns = 1 - span; }
    onZoomChange([ns, ne]);
  };

  return (
    <div className="shrink-0 px-1 py-1.5">
      <div
        ref={trackRef}
        className="relative h-3 bg-motorsport-dark cursor-pointer select-none touch-none"
        onClick={handleTrackClick}
      >
        <div
          className={`absolute inset-y-0 ${isFullRange ? 'bg-motorsport-surface-2' : 'bg-motorsport-border-strong cursor-grab active:cursor-grabbing'}`}
          style={{ left: `${leftPct}%`, right: `${100 - rightPct}%` }}
          onPointerDown={isFullRange ? undefined : (e) => startDrag(e, 'mid')}
          onClick={(e) => e.stopPropagation()}
        />
        <div
          className="absolute -inset-y-1 w-1.5 bg-motorsport-muted hover:bg-motorsport-text cursor-ew-resize transition-colors before:absolute before:-inset-x-2 before:inset-y-0 before:content-['']"
          style={{ left: `calc(${leftPct}% - 3px)` }}
          onPointerDown={(e) => startDrag(e, 'left')}
          onClick={(e) => e.stopPropagation()}
        />
        <div
          className="absolute -inset-y-1 w-1.5 bg-motorsport-muted hover:bg-motorsport-text cursor-ew-resize transition-colors before:absolute before:-inset-x-2 before:inset-y-0 before:content-['']"
          style={{ left: `calc(${rightPct}% - 3px)` }}
          onPointerDown={(e) => startDrag(e, 'right')}
          onClick={(e) => e.stopPropagation()}
        />
      </div>
    </div>
  );
}
