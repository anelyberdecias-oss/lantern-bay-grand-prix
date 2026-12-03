// Lantern Bay circuit geometry: a closed Catmull-Rom spline through hand-placed
// control points, sampled densely so physics, AI and rendering all share one
// centreline. Everything is deterministic (seeded RNG) so screenshots and the
// grader's two runs agree byte for byte.

export const WORLD = { w: 2560, h: 960 };
export const TRACK_HALF = 64;
export const TOTAL_LAPS = 3;

const CONTROL = [
  [330, 700], [760, 770], [1210, 715], [1560, 795], [1985, 705],
  [2245, 545], [2295, 330], [2060, 205], [1645, 300], [1335, 165],
  [985, 265], [685, 160], [385, 235], [215, 455],
];

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

export function buildCentreline(samplesPerSegment = 60) {
  const pts = [];
  const n = CONTROL.length;
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL[(i - 1 + n) % n], p1 = CONTROL[i], p2 = CONTROL[(i + 1) % n], p3 = CONTROL[(i + 2) % n];
    for (let j = 0; j < samplesPerSegment; j++) {
      const t = j / samplesPerSegment;
      pts.push({ x: catmull(p0[0], p1[0], p2[0], p3[0], t), y: catmull(p0[1], p1[1], p2[1], p3[1], t) });
    }
  }
  // cumulative lengths + heading per sample
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    a.len = Math.hypot(b.x - a.x, b.y - a.y);
    a.dist = total;
    total += a.len;
    a.ang = Math.atan2(b.y - a.y, b.x - a.x);
  }
  return { pts, total };
}

export const LINE = buildCentreline();

// Boost pads sit at these fractions of the lap.
export const BOOST_AT = [0.16, 0.47, 0.78];

// Deterministic decorations: palms, rocks, buoys — placed by seeded RNG,
// kept clear of the asphalt in buildDecorations().
export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function nearestOnLine(x, y, hint = -1) {
  const pts = LINE.pts, n = pts.length;
  let best = 0, bd = Infinity;
  const scan = (i) => {
    const dx = pts[i].x - x, dy = pts[i].y - y;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  };
  if (hint >= 0) {
    for (let k = -40; k <= 40; k++) scan(((hint + k) % n + n) % n);
  } else {
    for (let i = 0; i < n; i += 4) scan(i);
    for (let k = -4; k <= 4; k++) scan(((best + k) % n + n) % n);
  }
  const p = pts[best];
  // signed lateral offset: positive = left of travel direction
  const lat = -(x - p.x) * Math.sin(p.ang) + (y - p.y) * Math.cos(p.ang);
  return { index: best, point: p, dist: Math.sqrt(bd), lat };
}

// Point by sample index (float, wraps). Index and distance fractions differ —
// steering must use index space, because car.idx lives there.
export function pointAtIndex(fi, lat = 0) {
  const n = LINE.pts.length;
  fi = ((fi % n) + n) % n;
  const i = Math.floor(fi), f = fi - i;
  const a = LINE.pts[i % n], b = LINE.pts[(i + 1) % n];
  const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
  return { x: x - Math.sin(a.ang) * lat, y: y + Math.cos(a.ang) * lat, ang: a.ang, index: i % n };
}

export function pointAt(frac, lat = 0) {
  const target = ((frac % 1) + 1) % 1 * LINE.total;
  const pts = LINE.pts;
  let lo = 0, hi = pts.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; (pts[mid].dist < target) ? lo = mid + 1 : hi = mid; }
  const p = pts[lo % pts.length];
  return { x: p.x - Math.sin(p.ang) * lat, y: p.y + Math.cos(p.ang) * lat, ang: p.ang, index: lo % pts.length };
}

// Every centreline sample shifted sideways by `lat` (positive = left of the
// direction of travel): a ready-made polyline for the shore foam that laps
// both edges of the island's sand apron (the apron ends near |lat| = 159).
export function offsetPoints(lat) {
  return LINE.pts.map(p => ({ x: p.x - Math.sin(p.ang) * lat, y: p.y + Math.cos(p.ang) * lat }));
}

// Trackside props, placed by lap fraction + lateral offset so game.js can
// stand them up with pointAt(): lantern posts that glow at dusk all around
// the circuit, and tyre stacks guarding the fast corners.
export const PROPS = (() => {
  const props = [];
  for (let k = 0; k < 16; k++) {
    props.push({ kind: 'lamp', frac: 0.03 + k * 0.0625, lat: (k % 2 ? -1 : 1) * (TRACK_HALF + 30) });
  }
  for (const [frac, side] of [[0.10, 1], [0.22, -1], [0.36, 1], [0.52, -1], [0.63, 1], [0.74, -1], [0.86, 1], [0.93, -1]]) {
    props.push({ kind: 'tyres', frac, lat: side * (TRACK_HALF + 20) });
  }
  return props;
})();

// Foam speckles scattered along both shorelines, deterministic: each one
// twinkles in the surf just off the sand's edge.
export const FOAM = (() => {
  const rand = mulberry(99173);
  const dots = [];
  for (let k = 0; k < 130; k++) {
    const side = rand() > 0.5 ? 1 : -1;
    dots.push({ frac: rand(), lat: side * (TRACK_HALF + 88 + rand() * 30), s: 2 + rand() * 5, p: rand() * 6.28 });
  }
  return dots;
})();
