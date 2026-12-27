import { memo, useRef, useEffect } from 'react';
import trackOutlines from '@/data/track_outlines.json';
import { teamColor } from '@/utils/teams';
import type { DrsZone } from '@/utils/sectorLines';

type Pt = [number, number];
type Ctx = CanvasRenderingContext2D;

interface TrackOutline {
  name: string;
  centerline: Pt[];
  edge_right: Pt[];
  edge_left: Pt[];
}

const outlines = trackOutlines as unknown as Record<string, TrackOutline>;

const GREEN = '#00E85A';
const LINE_COLOUR = '#9AACBE';
// Drawn length of a DRS zone whose end is not known yet.
const OPEN_ZONE_M = 120;

interface Props {
  trackId?: number;
  trackLength?: number;
  playerCarIndex?: number;
  allLapDistances?: number[];
  carTeamIds?: number[];
  posX?: number;
  posZ?: number;
  lapNumber?: number;
  sessionType?: number;
  /** Sector 1 and sector 2 end, metres from the start line, once learned. */
  sectorDistances?: [number | null, number | null];
  /** DRS zones as activation point and end, metres from the start line. */
  drsZones?: DrsZone[];
}

// ── Geometry ──────────────────────────────────────────────────────────────────

function bounds(pts: Pt[]) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

// Scale and offset points to fill the canvas. Track data is pre-oriented to each
// circuit's real-world orientation, so no rotation is applied.
function project(pts: Pt[], scale: number, offX: number, offY: number): Pt[] {
  return pts.map(([x, y]) => [x * scale + offX, y * scale + offY] as Pt);
}

function buildScreenGeometry(outline: TrackOutline, W: number, H: number, pad = 16) {
  // Bounding box of the whole track shape (both edges)
  const b = bounds([...outline.edge_right, ...outline.edge_left]);
  const rangeX = b.maxX - b.minX || 1, rangeY = b.maxY - b.minY || 1;
  const scale = Math.min((W - pad * 2) / rangeX, (H - pad * 2) / rangeY);
  const offX = (W - rangeX * scale) / 2 - b.minX * scale;
  const offY = (H - rangeY * scale) / 2 - b.minY * scale;

  const centerline = project(outline.centerline, scale, offX, offY);

  return {
    edgeRight: project(outline.edge_right, scale, offX, offY),
    edgeLeft:  project(outline.edge_left,  scale, offX, offY),
    centerline,
    arcLengths: cumulativeLengths(centerline),
  };
}

// Cumulative distance along a polyline, normalised to 0..1. Centerline points are
// not evenly spaced (long straights are sampled sparsely), so lap distance has to
// be looked up by arc length rather than by point index.
function cumulativeLengths(pts: Pt[]): number[] {
  const out = new Array<number>(pts.length);
  out[0] = 0;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
    out[i] = out[i - 1] + Math.hypot(dx, dy);
  }
  const total = out[out.length - 1] || 1;
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function interpCenterline(centerline: Pt[], arcLengths: number[], t: number): Pt {
  const n = centerline.length;
  if (n === 0) return [0, 0];
  const target = Math.max(0, Math.min(1, t));

  // Binary search for the segment containing `target`
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arcLengths[mid] <= target) lo = mid; else hi = mid;
  }

  const span = arcLengths[hi] - arcLengths[lo];
  const f = span > 0 ? (target - arcLengths[lo]) / span : 0;
  return [centerline[lo][0] + (centerline[hi][0] - centerline[lo][0]) * f,
          centerline[lo][1] + (centerline[hi][1] - centerline[lo][1]) * f];
}

function tracePoly(ctx: CanvasRenderingContext2D, pts: Pt[]) {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
}

// Centerline points between two lap fractions, for stroking a stretch of track.
function centerlineSpan(centerline: Pt[], arcLengths: number[], t0: number, t1: number): Pt[] {
  const pts: Pt[] = [interpCenterline(centerline, arcLengths, t0)];
  for (let i = 0; i < centerline.length; i++) {
    if (arcLengths[i] > t0 && arcLengths[i] < t1) pts.push(centerline[i]);
  }
  pts.push(interpCenterline(centerline, arcLengths, t1));
  return pts;
}

// Nearest point on a polyline to p: used to stretch a sector line edge to edge.
function nearest(poly: Pt[], p: Pt): Pt {
  let best = poly[0], bestD = Infinity;
  for (const q of poly) {
    const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
    if (d < bestD) { bestD = d; best = q; }
  }
  return best;
}

// ── Drawing: known tracks ─────────────────────────────────────────────────────

type TrackGeometry = ReturnType<typeof buildScreenGeometry>;

function drawOutline(ctx: Ctx, geo: TrackGeometry) {
  tracePoly(ctx, [...geo.edgeRight, ...[...geo.edgeLeft].reverse()]);
  ctx.closePath();
  ctx.fillStyle = '#141B24';
  ctx.fill();

  ctx.strokeStyle = '#3A4A5C';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  tracePoly(ctx, geo.edgeRight); ctx.stroke();
  tracePoly(ctx, geo.edgeLeft);  ctx.stroke();

  // Start/finish line
  tracePoly(ctx, [geo.edgeRight[0], geo.edgeLeft[0]]);
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
}

// A line across the track at centerline point `c`, labelled just outside one edge.
function drawCrossLine(
  ctx: Ctx, geo: TrackGeometry, c: Pt,
  { colour, font, label, side, labelOffset }: {
    colour: string; font: string; label: string; side: 'left' | 'right'; labelOffset: number;
  },
) {
  const left = nearest(geo.edgeLeft, c);
  const right = nearest(geo.edgeRight, c);
  const [from, to] = side === 'left' ? [right, left] : [left, right];
  tracePoly(ctx, [from, to]);
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2;
  ctx.stroke();

  const nx = to[0] - from[0], ny = to[1] - from[1];
  const len = Math.hypot(nx, ny) || 1;
  ctx.fillStyle = colour;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, to[0] + (nx / len) * labelOffset, to[1] + (ny / len) * labelOffset);
}

// A green band along the centerline from the activation point to where cars close the
// flap, fainter while that end is unknown.
function drawDrsZones(ctx: Ctx, geo: TrackGeometry, zones: DrsZone[], trackLength: number) {
  for (const zone of zones) {
    const end = zone.end ?? Math.min(trackLength, zone.start + OPEN_ZONE_M);
    const span = centerlineSpan(geo.centerline, geo.arcLengths, zone.start / trackLength, end / trackLength);
    tracePoly(ctx, span);
    ctx.strokeStyle = zone.end == null ? 'rgba(0,232,90,0.35)' : 'rgba(0,232,90,0.6)';
    ctx.lineWidth = 6;
    ctx.lineCap = 'butt';
    ctx.stroke();
    drawCrossLine(ctx, geo, span[0], {
      colour: GREEN, font: '700 11px "Barlow Condensed", sans-serif', label: 'DRS', side: 'left', labelOffset: 14,
    });
  }
}

function drawSectorLines(ctx: Ctx, geo: TrackGeometry, sectors: [number | null, number | null], trackLength: number) {
  sectors.forEach((distance, i) => {
    if (distance == null) return;
    drawCrossLine(ctx, geo, interpCenterline(geo.centerline, geo.arcLengths, distance / trackLength), {
      colour: LINE_COLOUR, font: '600 12px "Barlow Condensed", sans-serif', label: `S${i + 1}`, side: 'right', labelOffset: 12,
    });
  });
}

function drawDot(ctx: Ctx, [x, y]: Pt, radius: number, colour: string) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = colour;
  ctx.fill();
}

function drawCars(ctx: Ctx, geo: TrackGeometry, lapDistances: number[], trackLength: number, teams: number[] | undefined, viewedCar: number) {
  lapDistances.forEach((distance, i) => {
    if (distance <= 0) return;
    const at = interpCenterline(geo.centerline, geo.arcLengths, distance / trackLength);
    const colour = teamColor(teams?.[i]);
    if (i === viewedCar) {
      // Orange ring: the one colour on the page that means "you"
      ctx.beginPath();
      ctx.arc(at[0], at[1], 10, 0, Math.PI * 2);
      ctx.strokeStyle = '#FF7A1A';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      drawDot(ctx, at, 6, colour);
    } else {
      drawDot(ctx, at, 5, colour);
      ctx.strokeStyle = '#07090C';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  });
}

// ── Drawing: tracks without an outline ────────────────────────────────────────

const emptyBounds = () => ({ minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity });

// The driven line so far: the previous lap dimmed, this lap on top with its last stretch highlighted.
function drawDrivenLine(
  ctx: Ctx, W: number, H: number,
  current: Pt[], previous: Pt[], extent: ReturnType<typeof emptyBounds>, position: Pt,
) {
  if (current.length + previous.length < 2) {
    ctx.fillStyle = LINE_COLOUR;
    ctx.font = '600 14px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Waiting for position data', W / 2, H / 2 + 5);
    return;
  }

  // The bounds restart with each lap, so they can be empty while the previous lap still shows.
  const { minX, maxX, minZ, maxZ } = Number.isFinite(extent.minX) ? extent : { minX: 0, maxX: 1, minZ: 0, maxZ: 1 };
  const pad = 10;
  const rangeX = maxX - minX || 1;
  const rangeZ = maxZ - minZ || 1;
  const scale = Math.min((W - pad * 2) / rangeX, (H - pad * 2) / rangeZ);
  const offX = (W - rangeX * scale) / 2 - minX * scale;
  const offZ = (H - rangeZ * scale) / 2 - minZ * scale;
  const toScreen = ([x, z]: Pt): Pt => [x * scale + offX, z * scale + offZ];

  if (previous.length >= 2) {
    tracePoly(ctx, previous.map(toScreen));
    ctx.strokeStyle = '#1A2840';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  if (current.length >= 2) {
    tracePoly(ctx, current.map(toScreen));
    ctx.strokeStyle = '#1166FF';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    const recent = current.slice(-80).map(toScreen);
    ctx.lineWidth = 2;
    for (let i = 1; i < recent.length; i++) {
      tracePoly(ctx, [recent[i - 1], recent[i]]);
      ctx.strokeStyle = `rgba(0,229,255,${(i / recent.length) * 0.9})`;
      ctx.stroke();
    }
  }
  if (position[0] !== 0 || position[1] !== 0) {
    const at = toScreen(position);
    drawDot(ctx, at, 7, 'rgba(255,107,0,0.3)');
    drawDot(ctx, at, 4, '#ff6b00');
  }
}

// ── Component ─────────────────────────────────────────────────────────────────

interface GeoCache extends TrackGeometry { trackId: number }

function TrackMapCanvas(props: Props) {
  const { trackId, trackLength, playerCarIndex, allLapDistances, carTeamIds, posX, posZ, lapNumber, sessionType } = props;
  const canvasRef  = useRef<HTMLCanvasElement>(null);
  const needsDraw  = useRef(true);
  const geoCache   = useRef<GeoCache | null>(null);

  // The driven line, for tracks without an outline
  const traceCurrentRef = useRef<Pt[]>([]);
  const tracePrevRef    = useRef<Pt[]>([]);
  const lastLapRef      = useRef<number | undefined>(undefined);
  const lastTrackRef    = useRef<number | undefined>(undefined);
  const lastSessRef     = useRef<number | undefined>(undefined);
  const traceBounds     = useRef(emptyBounds());

  // The draw loop outlives renders, so it reads the latest props through a ref.
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let rafId = 0;
    let lastW = 0, lastH = 0, lastDpr = 0;

    const draw = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr  = window.devicePixelRatio || 1;
      const { width: W, height: H } = canvas.getBoundingClientRect();
      if (W === 0 || H === 0) return;

      if (W !== lastW || H !== lastH || dpr !== lastDpr) {
        lastW = W; lastH = H; lastDpr = dpr;
        canvas.width  = W * dpr;
        canvas.height = H * dpr;
        geoCache.current = null;
      }

      // Reset transform before clearing so clearRect always covers the full canvas
      ctx.resetTransform();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const p = propsRef.current;
      const outline = p.trackId !== undefined ? outlines[String(p.trackId)] : undefined;
      if (p.trackId === undefined || !outline) {
        drawDrivenLine(ctx, W, H, traceCurrentRef.current, tracePrevRef.current, traceBounds.current, [p.posX ?? 0, p.posZ ?? 0]);
        return;
      }

      if (geoCache.current?.trackId !== p.trackId) {
        geoCache.current = { trackId: p.trackId, ...buildScreenGeometry(outline, W, H) };
      }
      const geo = geoCache.current;
      drawOutline(ctx, geo);
      if (!p.trackLength || p.trackLength <= 0) return;
      if (p.drsZones) drawDrsZones(ctx, geo, p.drsZones, p.trackLength);
      if (p.sectorDistances) drawSectorLines(ctx, geo, p.sectorDistances, p.trackLength);
      if (p.allLapDistances) drawCars(ctx, geo, p.allLapDistances, p.trackLength, p.carTeamIds, p.playerCarIndex ?? 0);
    };

    const loop = () => {
      if (document.visibilityState === 'visible' && needsDraw.current) {
        needsDraw.current = false;
        draw();
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    // Text drawn before the web font arrives is in a fallback face
    document.fonts.ready.then(() => { needsDraw.current = true; });

    const onVis = () => { if (document.visibilityState === 'visible') needsDraw.current = true; };
    document.addEventListener('visibilitychange', onVis);
    const resized = new ResizeObserver(() => { needsDraw.current = true; });
    if (canvasRef.current) resized.observe(canvasRef.current);
    return () => { cancelAnimationFrame(rafId); resized.disconnect(); document.removeEventListener('visibilitychange', onVis); };
  }, []);

  // Extend the driven line and ask for a redraw
  useEffect(() => {
    const { trackId: tid, sessionType: st, lapNumber: ln, posX: px = 0, posZ: pz = 0 } = propsRef.current;
    const hasBaked = tid !== undefined && outlines[String(tid)] !== undefined;

    if (hasBaked) {
      needsDraw.current = true;
      return;
    }

    const trackChanged = tid !== undefined && lastTrackRef.current !== undefined && tid !== lastTrackRef.current;
    const sessChanged  = st  !== undefined && lastSessRef.current  !== undefined && st  !== lastSessRef.current;
    if (trackChanged || sessChanged) {
      traceCurrentRef.current = [];
      tracePrevRef.current    = [];
      traceBounds.current     = emptyBounds();
    }
    lastTrackRef.current = tid;
    lastSessRef.current  = st;

    if (ln !== undefined && lastLapRef.current !== undefined && ln !== lastLapRef.current && traceCurrentRef.current.length > 0) {
      tracePrevRef.current    = traceCurrentRef.current;
      traceCurrentRef.current = [];
      traceBounds.current     = emptyBounds();
    }
    lastLapRef.current = ln;

    if (px !== 0 || pz !== 0) {
      traceCurrentRef.current.push([px, pz]);
      const b = traceBounds.current;
      if (px < b.minX) b.minX = px; if (px > b.maxX) b.maxX = px;
      if (pz < b.minZ) b.minZ = pz; if (pz > b.maxZ) b.maxZ = pz;
    }
    needsDraw.current = true;
  }, [trackId, trackLength, playerCarIndex, allLapDistances, carTeamIds, posX, posZ, lapNumber, sessionType]);

  return (
    <div className="flex flex-col h-full">
      <canvas ref={canvasRef} className="flex-1 w-full min-h-[120px] bg-motorsport-black" />
    </div>
  );
}

export default memo(TrackMapCanvas);
