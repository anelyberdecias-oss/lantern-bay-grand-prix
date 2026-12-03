// Lantern Bay Grand Prix — an original top-down sunset island circuit racer.
// 3 laps against 4 rivals on a lighthouse island: drift, boost pads, fading
// skid marks, drift smoke, boost sparks, a lap counter, a speed readout, a
// live position tower, a track minimap and a chequered finish that ends the
// race. Keyboard (arrows / WASD) and mouse (hold to steer toward the pointer,
// click = throttle). No network, no libraries.

import { WORLD, TRACK_HALF, TOTAL_LAPS, LINE, BOOST_AT, PROPS, FOAM, offsetPoints, nearestOnLine, pointAt, pointAtIndex, mulberry } from './track.js';
import { SoundFX } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const sfx = new SoundFX();
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const DEMO = SHOT !== null || params.has('demo');

// ---------- deterministic scenery ----------
const rng = mulberry(20261203);
const palms = [], rocks = [], buoys = [];
{
  let tries = 0;
  while (palms.length < 46 && tries++ < 900) {
    const x = 90 + rng() * (WORLD.w - 180), y = 70 + rng() * (WORLD.h - 140);
    if (nearestOnLine(x, y).dist > TRACK_HALF + 55) palms.push({ x, y, s: 0.75 + rng() * 0.8, r: rng() * 6.28 });
  }
  tries = 0;
  while (rocks.length < 16 && tries++ < 500) {
    const x = rng() * WORLD.w, y = rng() * WORLD.h;
    if (nearestOnLine(x, y).dist > TRACK_HALF + 130) rocks.push({ x, y, s: 6 + rng() * 13, r: rng() * 6.28 });
  }
  for (let i = 0; i < 9; i++) buoys.push({ x: 60 + rng() * (WORLD.w - 120), y: 40 + rng() * (WORLD.h - 80), p: rng() * 6.28 });
}

// ---------- cars ----------
const CAR_COLORS = [
  { body: '#e8342e', trim: '#ffd9d6', name: 'YOU' },
  { body: '#12b5a5', trim: '#d7fffa', name: 'MAKO' },
  { body: '#f5a623', trim: '#fff3d6', name: 'SOL' },
  { body: '#7c5cd6', trim: '#e9e2ff', name: 'VIOLET' },
  { body: '#ff5d8f', trim: '#ffe3ee', name: 'CORAL' },
];
function makeCar(i, frac, lat, skill) {
  const p = pointAt(frac, lat);
  return {
    i, x: p.x, y: p.y, ang: p.ang, vx: 0, vy: 0, speed: 0,
    idx: p.index, progress: frac * LINE.pts.length, lapProg: 0, lap: 1,
    finished: false, finishTime: 0, skill, lat, color: CAR_COLORS[i],
    boost: 0, skid: 0, wobble: rng() * 6.28,
  };
}
let cars = [];
function gridStart() {
  cars = [
    makeCar(0, 0.005, -26, 1),
    makeCar(1, 0.988, 24, 0.965),
    makeCar(2, 0.988, -24, 0.945),
    makeCar(3, 0.972, 0, 0.925),
    makeCar(4, 0.956, 22, 0.905),
  ];
}
gridStart();
const player = () => cars[0];

// ---------- race state ----------
let mode = 'title'; // title | count | race | done
let countT = 0, raceTime = 0, lastLapTime = 0, lastLapDur = 0, bestLap = Infinity, banner = '', bannerT = 0;
let goT = 0, countHold = false; // goT: green start lights linger; countHold freezes the count (screenshot setup)
let skids = [], puffs = [], sparks = [], confetti = [], camShake = 0;
const keys = {};
let pointer = { down: false, x: 0, y: 0 };

addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  keys[e.key.toLowerCase()] = true;
  sfx.ensure();
  if (mode === 'title' && (e.key === 'Enter' || e.key === ' ')) startRace();
  else if (mode === 'done' && (e.key === 'Enter' || e.key === ' ')) { gridStart(); startRace(); }
  if (e.key.toLowerCase() === 'm') { const m = sfx.toggleMute(); showBanner(m ? 'SOUND OFF' : 'SOUND ON', 0.8); }
  if (e.key.toLowerCase() === 'r' && mode === 'race') { gridStart(); startRace(); }
});
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('pointerdown', (e) => { pointer.down = true; setPointer(e); sfx.ensure(); if (mode === 'title') startRace(); else if (mode === 'done') { gridStart(); startRace(); } });
addEventListener('pointerup', () => { pointer.down = false; });
addEventListener('pointermove', setPointer);
function setPointer(e) {
  const r = canvas.getBoundingClientRect();
  pointer.x = (e.clientX - r.left) / r.width * WORLD.w;
  pointer.y = (e.clientY - r.top) / r.height * WORLD.h;
}
function showBanner(text, secs = 1.6) { banner = text; bannerT = secs; }
function startRace() {
  mode = 'count'; countT = 3.999; raceTime = 0; lastLapTime = 0; lastLapDur = 0; bestLap = Infinity;
  goT = 0; countHold = false;
  skids = []; puffs = []; sparks = []; confetti = [];
  cars.forEach(c => { c.lap = 1; c.lapProg = 0; c.progress = c.idx; c.finished = false; });
  sfx.ensure();
}

// ---------- driving ----------
// Race progress in centreline samples. lapProg is already the unwrapped
// total (stepCar accumulates it across the start line and derives the lap
// from it), so it is used as-is. Shared by the position tower, the minimap
// gaps and the AI's rubber-banding.
function totalProg(c) { return c.lapProg; }
function driveAI(c, dt) {
  const near = nearestOnLine(c.x, c.y, c.idx);
  let look, topBase = 352;
  if (near.dist > TRACK_HALF + 26) {
    // off the asphalt: aim straight back at the centreline a little ahead
    look = pointAtIndex(near.index + 14, 0);
    topBase = 195;
  } else {
    look = pointAtIndex(c.idx + 12 + Math.abs(c.speed) * 0.035, clamp(near.lat * -0.6, -26, 26) + Math.sin(c.wobble + raceTime * 0.35) * 13 + c.lat * 0.4);
  }
  const want = Math.atan2(look.y - c.y, look.x - c.x);
  let da = wrapAngle(want - c.ang);
  c.ang += clamp(da, -3.5 * dt, 3.5 * dt);
  const curve = Math.abs(da);
  // light rubber-banding: a rival well behind the player finds a little
  // extra pace, one well ahead eases off a touch — races stay close without
  // ever looking rigged (at most about +5% / -4%).
  const band = c.i === 0 ? 0 : clamp((totalProg(player()) - totalProg(c)) * 0.00006, -0.04, 0.05);
  const top = topBase * c.skill * (1 + band) * (curve > 0.5 ? 0.58 : curve > 0.28 ? 0.8 : 1);
  c.speed = approach(c.speed, top, (c.speed < top ? 165 : 300) * dt);
  stepCar(c, dt, false);
}
function drivePlayer(c, dt) {
  let throttle = 0, steer = 0, brake = false, drift = false;
  if (DEMO) { driveAI(c, dt); return; }
  if (keys['arrowup'] || keys['w']) throttle = 1;
  if (keys['arrowdown'] || keys['s']) brake = true;
  if (keys['arrowleft'] || keys['a']) steer = -1;
  if (keys['arrowright'] || keys['d']) steer = 1;
  if (keys[' '] || keys['shift']) drift = true;
  if (pointer.down) {
    const want = Math.atan2(pointer.y - c.y, pointer.x - c.x);
    const da = wrapAngle(want - c.ang);
    steer = clamp(da * 2.4, -1, 1);
    throttle = Math.abs(da) < 1.25 ? 1 : 0;
  }
  const grip = drift ? 0.86 : 0.965;
  c.ang += steer * (1.55 + Math.min(1.05, Math.abs(c.speed) / 260)) * dt * (c.speed < -5 ? -1 : 1) * (drift ? 1.4 : 1);
  const top = c.boost > 0 ? 520 : 392;
  if (throttle) c.speed = approach(c.speed, top, 235 * dt);
  else if (brake) c.speed = approach(c.speed, -95, 320 * dt);
  else c.speed = approach(c.speed, 0, 60 * dt);
  c.drift = drift && Math.abs(c.speed) > 130;
  stepCar(c, dt, true, grip);
}
function stepCar(c, dt, isPlayer, grip = 0.94) {
  const near = nearestOnLine(c.x, c.y, c.idx);
  c.idx = near.index;
  // unwrapped progress for laps / position
  if (c.prevIdx !== undefined) {
    let d = c.idx - c.prevIdx;
    if (d < -LINE.pts.length / 2) d += LINE.pts.length;
    if (d > LINE.pts.length / 2) d -= LINE.pts.length;
    // The nearest-point projection can sweep along the line faster than the
    // car itself moves when the car cuts far across the inside of a bend
    // (or is shoved there), which would credit progress it never drove.
    // Cap the step at the car's own travel this frame plus a shove
    // allowance, so progress always matches distance actually covered.
    const maxD = Math.hypot(c.vx, c.vy) * dt / (LINE.total / LINE.pts.length) + 3.5;
    if (d > maxD) d = maxD; else if (d < -maxD) d = -maxD;
    c.lapProg += d;
  }
  c.prevIdx = c.idx;
  const onTrack = near.dist <= TRACK_HALF + 8;
  // boost pads (BOOST_AT is in distance fraction; pads are drawn with pointAt)
  const frac = LINE.pts[c.idx].dist / LINE.total;
  if (onTrack && BOOST_AT.some(b => Math.abs(frac - b) < 0.0022) && c.boost <= 0) {
    c.boost = 0.85;
    if (isPlayer) { sfx.boost(); showBanner('BOOST!', 0.7); }
  }
  if (c.boost > 0) { c.boost -= dt; c.speed = Math.min(c.speed + 320 * dt, 540); }
  // off the asphalt the car bogs down toward a 120 crawl — but never below
  // it, so a car (or an AI driver) that ends up in the rough can always
  // pick its way back to the track instead of stalling there for good
  if (!onTrack && c.speed > 120) c.speed = approach(c.speed, 120, 480 * dt);
  const fx = Math.cos(c.ang), fy = Math.sin(c.ang);
  const fwd = c.vx * fx + c.vy * fy;
  const sideX = c.vx - fx * fwd, sideY = c.vy - fy * fwd;
  const target = c.speed;
  c.vx = fx * (fwd + (target - fwd) * Math.min(1, 7 * dt)) + sideX * grip;
  c.vy = fy * (fwd + (target - fwd) * Math.min(1, 7 * dt)) + sideY * grip;
  c.x += c.vx * dt; c.y += c.vy * dt;
  c.x = clamp(c.x, 26, WORLD.w - 26); c.y = clamp(c.y, 26, WORLD.h - 26);
  c.speedMag = Math.hypot(c.vx, c.vy);
  // skid marks + drift smoke from every car, not just the player's: a whole
  // field sliding through a corner paints the asphalt and puffs together.
  const sliding = Math.hypot(sideX, sideY) > 52 && onTrack;
  c.sliding = sliding;
  if (sliding) {
    c.skid += dt;
    if (c.skid > 0.03) { c.skid = 0; skids.push({ x: c.x - fx * 12, y: c.y - fy * 12, a: c.ang, life: 5 }); if (skids.length > 640) skids.shift(); }
    if (Math.random() < 0.5) puffs.push({ x: c.x - fx * 16, y: c.y - fy * 16, r: 5, life: 0.55, max: 0.55 });
  }
  // boost sparks stream from the tailpipes while a boost lasts
  if (c.boost > 0) {
    for (let k = 0; k < 2; k++) {
      sparks.push({
        x: c.x - fx * 30 + (Math.random() - 0.5) * 10, y: c.y - fy * 30 + (Math.random() - 0.5) * 10,
        vx: -fx * (120 + Math.random() * 140) + (Math.random() - 0.5) * 60,
        vy: -fy * (120 + Math.random() * 140) + (Math.random() - 0.5) * 60,
        life: 0.32, max: 0.32, hue: 16 + Math.random() * 32,
      });
    }
    if (sparks.length > 260) sparks.splice(0, sparks.length - 260);
  }
  // lap counting from unwrapped progress
  const lapLen = LINE.pts.length;
  const newLap = Math.floor(c.lapProg / lapLen) + 1;
  if (newLap !== c.lap && c.lapProg > lapLen * 0.5) {
    c.lap = newLap;
    if (isPlayer && mode === 'race') {
      const lt = raceTime - lastLapTime; lastLapTime = raceTime;
      lastLapDur = lt;
      bestLap = Math.min(bestLap, lt);
      if (c.lap > TOTAL_LAPS && !c.finished) finishRace(c);
      else if (c.lap === TOTAL_LAPS) { showBanner('FINAL LAP!', 1.8); sfx.beep(660, 0.18, 'square', 0.06); }
      else { showBanner('LAP ' + c.lap, 1.4); sfx.beep(520, 0.14, 'square', 0.05); }
    }
  }
  if (c.lap > TOTAL_LAPS && !c.finished && !isPlayer) { c.finished = true; c.finishTime = raceTime; }
}
function finishRace(c) {
  c.finished = true; c.finishTime = raceTime;
  mode = 'done';
  const pos = positionOf(c);
  showBanner('', 0);
  for (let i = 0; i < 90; i++) confetti.push({ x: c.x + (Math.random() - 0.5) * 320, y: c.y - Math.random() * 160, vx: (Math.random() - 0.5) * 60, vy: 26 + Math.random() * 70, r: Math.random() * 6.28, hue: Math.floor(Math.random() * 360), life: 2.6 });
  sfx.jingle();
}
// Standings score: a finished car is classified by its finish time, ahead
// of every car still racing (a finisher keeps circulating, so its raw
// progress must not reorder it against other finishers); a car still racing
// is scored by laps completed + progress.
function raceScore(c) {
  return c.finished ? 1e9 - c.finishTime : (c.lap - 1) * 1e7 + c.lapProg;
}
function positionOf(me) {
  return 1 + cars.filter(c => c !== me && raceScore(c) > raceScore(me)).length;
}
function wrapAngle(a) { while (a > Math.PI) a -= 6.2832; while (a < -Math.PI) a += 6.2832; return a; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function approach(v, t, step) { return v < t ? Math.min(t, v + step) : Math.max(t, v - step); }

// ---------- rendering ----------
function pathFromLine(scale = 1) {
  ctx.beginPath();
  LINE.pts.forEach((p, i) => { i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
  ctx.closePath();
}
function strokeTrack(width, style, dash = []) {
  ctx.save();
  ctx.lineWidth = width; ctx.strokeStyle = style; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.setLineDash(dash);
  pathFromLine(); ctx.stroke();
  ctx.restore();
}
function drawWorld(t) {
  // sea
  const sea = ctx.createLinearGradient(0, 0, WORLD.w, WORLD.h);
  sea.addColorStop(0, '#1b6f8f'); sea.addColorStop(0.55, '#14586f'); sea.addColorStop(1, '#0d4258');
  ctx.fillStyle = sea; ctx.fillRect(0, 0, WORLD.w, WORLD.h);
  // sun glitter + waves: dashes that shimmer and drift with the swell
  ctx.save(); ctx.strokeStyle = '#ffe9b0'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    const y = 40 + ((i * 173) % (WORLD.h - 80));
    const x = ((i * 389 + Math.sin(t * 0.8 + i * 1.7) * 14 + t * 6) % WORLD.w + WORLD.w) % WORLD.w;
    ctx.globalAlpha = 0.09 + 0.09 * (0.5 + 0.5 * Math.sin(t * 1.9 + i * 2.3));
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 46, y); ctx.stroke();
  }
  // slow wave arcs rolling across the bay
  ctx.strokeStyle = '#bfe8f5'; ctx.lineWidth = 2.5;
  for (let i = 0; i < 14; i++) {
    const y = 60 + ((i * 257) % (WORLD.h - 120));
    const x = ((i * 613 + t * 22) % (WORLD.w + 160)) - 80;
    ctx.globalAlpha = 0.10 + 0.06 * Math.sin(t * 1.3 + i);
    ctx.beginPath(); ctx.arc(x, y, 26, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
  }
  ctx.restore();
  // buoys bobbing
  for (const b of buoys) {
    const bob = Math.sin(t * 1.6 + b.p) * 3;
    if (nearestOnLine(b.x, b.y).dist < TRACK_HALF + 120) continue;
    ctx.fillStyle = '#ff5d47'; ctx.beginPath(); ctx.arc(b.x, b.y + bob, 7, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillRect(b.x - 7, b.y + bob - 2, 14, 4);
  }
  // island: sand apron, then grass, following the circuit shape
  strokeTrack(TRACK_HALF * 2 + 190, '#e8cf9a');
  strokeTrack(TRACK_HALF * 2 + 118, '#57a75a');
  strokeTrack(TRACK_HALF * 2 + 104, '#4c9a50');
  // grass infield inside the loop, with a small lagoon pond
  pathFromLine(); ctx.fillStyle = '#4c9a50'; ctx.fill();
  ctx.save();
  ctx.fillStyle = '#e8cf9a'; ctx.beginPath(); ctx.ellipse(1490, 505, 268, 96, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#2b7d9e'; ctx.beginPath(); ctx.ellipse(1490, 505, 238, 74, 0, 0, 6.29); ctx.fill();
  ctx.globalAlpha = 0.25; ctx.strokeStyle = '#ffe9b0'; ctx.lineWidth = 3;
  for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.moveTo(1330 + i * 47, 482 + (i % 3) * 22); ctx.lineTo(1372 + i * 47, 482 + (i % 3) * 22); ctx.stroke(); }
  ctx.restore();
  // infield sunset meadow tint
  strokeTrack(30, 'rgba(255,170,60,0.10)');
  // shore foam: two dashed surf lines sliding along both edges of the sand
  // apron, plus twinkling speckles scattered in the wash
  ctx.save();
  ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  for (const side of [1, -1]) {
    const pts = offsetPoints(side * (TRACK_HALF + 99));
    ctx.setLineDash([16, 22]);
    ctx.lineDashOffset = -t * 26 + (side > 0 ? 0 : 12);
    ctx.beginPath();
    pts.forEach((p, i) => { i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
    ctx.closePath(); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.fillStyle = '#ffffff';
  for (const f of FOAM) {
    const p = pointAt(f.frac, f.lat);
    ctx.globalAlpha = 0.16 + 0.30 * (0.5 + 0.5 * Math.sin(t * 2.1 + f.p));
    ctx.beginPath(); ctx.arc(p.x, p.y, f.s, 0, 6.29); ctx.fill();
  }
  ctx.restore();
  // rocks in the sea
  for (const r of rocks) {
    ctx.save(); ctx.translate(r.x, r.y); ctx.rotate(r.r);
    ctx.fillStyle = '#7d8a93'; ctx.beginPath(); ctx.ellipse(0, 0, r.s, r.s * 0.62, 0, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#97a5ad'; ctx.beginPath(); ctx.ellipse(-r.s * 0.25, -r.s * 0.2, r.s * 0.5, r.s * 0.3, 0, 0, 6.29); ctx.fill();
    ctx.restore();
  }
  // palms
  for (const p of palms) drawPalm(p, t);
  // asphalt + kerbs + edge lines
  strokeTrack(TRACK_HALF * 2 + 14, '#e33f33');
  strokeTrack(TRACK_HALF * 2 + 14, '#f6f2ea', []);
  // kerb stripes: overlay dashed red
  ctx.save(); ctx.globalAlpha = 0.9; strokeTrack(TRACK_HALF * 2 + 14, '#d63a30', [46, 46]); ctx.restore();
  strokeTrack(TRACK_HALF * 2, '#3d4148');
  strokeTrack(TRACK_HALF * 2 - 6, '#454a52');
  strokeTrack(5, 'rgba(255,255,255,0.75)', [34, 40]);
  // boost pads
  for (const b of BOOST_AT) {
    const p = pointAt(b, 0);
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.ang);
    const pulse = 0.72 + Math.sin(t * 5 + b * 20) * 0.28;
    ctx.globalAlpha = pulse;
    ctx.fillStyle = '#ffb300';
    for (let k = -1; k <= 1; k++) {
      ctx.beginPath();
      ctx.moveTo(k * 30 - 12, -22); ctx.lineTo(k * 30 + 14, 0); ctx.lineTo(k * 30 - 12, 22); ctx.lineTo(k * 30 - 2, 0);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  // trackside props: glowing lantern posts and tyre stacks (from track.js)
  for (const prop of PROPS) {
    const p = pointAt(prop.frac, prop.lat);
    if (prop.kind === 'lamp') drawLamp(p, t);
    else drawTyreStack(p);
  }
  drawPennants(t);
  // start / finish chequered line + gantry
  const s = pointAt(0, 0);
  ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.ang + Math.PI / 2);
  const sq = TRACK_HALF / 4;
  for (let rI = 0; rI < 2; rI++) for (let cI = -4; cI < 4; cI++) {
    ctx.fillStyle = (rI + cI) % 2 ? '#14161a' : '#f7f7f7';
    ctx.fillRect(cI * sq, -sq + rI * sq, sq, sq);
  }
  ctx.restore();
  ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.ang);
  ctx.fillStyle = '#26303a';
  ctx.fillRect(-8, -TRACK_HALF - 34, 16, 14); ctx.fillRect(-8, TRACK_HALF + 20, 16, 14);
  ctx.fillStyle = '#ffb300'; ctx.fillRect(-8, -TRACK_HALF - 34, 16, 5); ctx.fillRect(-8, TRACK_HALF + 29, 16, 5);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 17px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.save(); ctx.translate(0, -TRACK_HALF - 22); ctx.fillText('LANTERN BAY', 0, 0); ctx.restore();
  ctx.restore();
  drawGrandstand(t);
  drawLighthouse(t);
}
function drawPalm(p, t) {
  ctx.save(); ctx.translate(p.x, p.y); ctx.scale(p.s, p.s);
  // soft shadow pooling at the base, stretched away from the low sun
  ctx.fillStyle = 'rgba(20,40,20,0.20)';
  ctx.beginPath(); ctx.ellipse(6, 12, 24, 8, 0.3, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#7a5230'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, 10); ctx.quadraticCurveTo(4, -6, 9, -16); ctx.stroke();
  // fronds sway gently in the sea breeze
  const sway = Math.sin(t * 1.4 + p.r * 3.1) * 0.055;
  ctx.strokeStyle = '#2e8b47'; ctx.lineWidth = 4.5;
  for (let k = 0; k < 6; k++) {
    const a = p.r + k * 1.05 + sway;
    ctx.beginPath(); ctx.moveTo(9, -16);
    ctx.quadraticCurveTo(9 + Math.cos(a) * 17, -16 + Math.sin(a) * 10 - 5, 9 + Math.cos(a) * 30, -16 + Math.sin(a) * 16 + 6);
    ctx.stroke();
  }
  // a pair of coconuts tucked under the crown
  ctx.fillStyle = '#6b4423';
  ctx.beginPath(); ctx.arc(5, -13, 3.4, 0, 6.29); ctx.arc(12, -11, 3, 0, 6.29); ctx.fill();
  ctx.restore();
}
function drawLamp(p, t) {
  ctx.save(); ctx.translate(p.x, p.y);
  ctx.fillStyle = 'rgba(20,40,20,0.18)';
  ctx.beginPath(); ctx.ellipse(3, 8, 13, 4.5, 0.3, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#2c3540'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(0, -14); ctx.stroke();
  // warm dusk glow, breathing very slightly
  const glow = ctx.createRadialGradient(0, -18, 1, 0, -18, 21 + Math.sin(t * 2.2 + p.x) * 2.5);
  glow.addColorStop(0, 'rgba(255,214,120,0.85)');
  glow.addColorStop(0.35, 'rgba(255,180,80,0.35)');
  glow.addColorStop(1, 'rgba(255,180,80,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, -18, 24, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#26303a'; ctx.fillRect(-4.6, -24, 9.2, 4);
  ctx.fillStyle = '#ffe98a'; ctx.beginPath(); ctx.arc(0, -18, 3.6, 0, 6.29); ctx.fill();
  ctx.restore();
}
function drawTyreStack(p) {
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.ang || 0);
  ctx.fillStyle = 'rgba(20,30,20,0.20)';
  ctx.beginPath(); ctx.ellipse(3, 6, 17, 6.5, 0, 0, 6.29); ctx.fill();
  // three stacked tyres, the top one painted in sunset red-and-white bands
  for (let k = 0; k < 3; k++) {
    const y = -k * 5.5;
    ctx.fillStyle = '#22252b'; ctx.beginPath(); ctx.arc(0, y, 12.5, 0, 6.29); ctx.fill();
    ctx.fillStyle = k === 2 ? '#e33f33' : '#3a3f47'; ctx.beginPath(); ctx.arc(0, y, 8.6, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#15171b'; ctx.beginPath(); ctx.arc(0, y, 4.6, 0, 6.29); ctx.fill();
  }
  ctx.restore();
}
function drawPennants(t) {
  // a string of pennant flags sagging across the start line, fluttering
  const a = pointAt(0.001, -(TRACK_HALF + 14));
  const b = pointAt(0.001, TRACK_HALF + 14);
  const sag = 26;
  ctx.save();
  ctx.strokeStyle = 'rgba(30,36,44,0.75)'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(a.x, a.y);
  ctx.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + sag, b.x, b.y);
  ctx.stroke();
  const hues = ['#e8342e', '#ffb300', '#12b5a5', '#f7f7f7', '#7c5cd6', '#ff5d8f'];
  for (let k = 0; k < 12; k++) {
    const u = (k + 0.5) / 12;
    const x = (1 - u) * (1 - u) * a.x + 2 * (1 - u) * u * ((a.x + b.x) / 2) + u * u * b.x;
    const y = (1 - u) * (1 - u) * a.y + 2 * (1 - u) * u * ((a.y + b.y) / 2 + sag) + u * u * b.y;
    const flutter = Math.sin(t * 4.2 + k * 1.35) * 3.2;
    ctx.fillStyle = hues[k % hues.length];
    ctx.beginPath();
    ctx.moveTo(x - 9, y); ctx.lineTo(x + 9, y); ctx.lineTo(x + flutter, y + 15);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}
function drawGrandstand(t) {
  // in the infield, facing the start straight
  const x = 600, y = 548;
  ctx.save(); ctx.translate(x, y); ctx.rotate(-0.04);
  ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(-138, -34, 286, 86);
  ctx.fillStyle = '#31435c'; ctx.fillRect(-140, -38, 290, 84);
  // three flags rippling along the roof line
  for (const [fx, col] of [[-118, '#e8342e'], [0, '#ffb300'], [118, '#12b5a5']]) {
    ctx.strokeStyle = '#20262e'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(fx, -38); ctx.lineTo(fx, -62); ctx.stroke();
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(fx, -62);
    ctx.quadraticCurveTo(fx + 11, -60 + Math.sin(t * 5 + fx) * 2.4, fx + 21, -57 + Math.sin(t * 5 + fx + 1) * 3);
    ctx.quadraticCurveTo(fx + 11, -54 + Math.sin(t * 5 + fx) * 2.4, fx, -51);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#f2f5f8'; ctx.fillRect(-140, -38, 290, 15);
  ctx.fillStyle = '#e8342e'; ctx.font = 'bold 13px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('LANTERN BAY GRAND PRIX', 5, -27);
  const r2 = mulberry(7);
  for (let row = 0; row < 4; row++) for (let i = 0; i < 34; i++) {
    ctx.fillStyle = `hsl(${Math.floor(r2() * 360)},72%,${52 + r2() * 22}%)`;
    ctx.fillRect(-128 + i * 8, -14 + row * 13, 5, 7);
  }
  ctx.fillStyle = '#ffd34d'; ctx.fillRect(-140, 40, 290, 6);
  ctx.restore();
}
function drawLighthouse(t) {
  const x = 118, y = 118;
  ctx.save();
  ctx.fillStyle = '#e8cf9a'; ctx.beginPath(); ctx.ellipse(x, y + 34, 86, 40, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#57a75a'; ctx.beginPath(); ctx.ellipse(x, y + 26, 66, 29, 0, 0, 6.29); ctx.fill();
  // rotating beam
  ctx.save(); ctx.translate(x, y - 58); ctx.rotate(Math.sin(t * 0.7) * 0.5);
  const beam = ctx.createLinearGradient(0, 0, 210, 0);
  beam.addColorStop(0, 'rgba(255,236,170,0.5)'); beam.addColorStop(1, 'rgba(255,236,170,0)');
  ctx.fillStyle = beam; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(215, -26); ctx.lineTo(215, 26); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#f7f4ec'; ctx.fillRect(x - 13, y - 52, 26, 62);
  ctx.fillStyle = '#e8342e'; ctx.fillRect(x - 13, y - 38, 26, 13); ctx.fillRect(x - 13, y - 14, 26, 13);
  ctx.fillStyle = '#26303a'; ctx.fillRect(x - 17, y - 66, 34, 15);
  ctx.fillStyle = '#ffe98a'; ctx.beginPath(); ctx.arc(x, y - 58, 6, 0, 6.29); ctx.fill();
  ctx.restore();
}
function drawCar(c, t) {
  ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.ang);
  ctx.fillStyle = 'rgba(0,0,0,0.30)'; ctx.beginPath(); ctx.ellipse(3, 5, 30, 14, 0, 0, 6.29); ctx.fill();
  // tyres
  ctx.fillStyle = '#14161a';
  for (const [tx, ty] of [[15, -15], [15, 15], [-15, -15], [-15, 15]]) { ctx.save(); ctx.translate(tx, ty); ctx.fillRect(-6, -3.4, 12, 6.8); ctx.restore(); }
  // body
  const grad = ctx.createLinearGradient(-26, 0, 28, 0);
  grad.addColorStop(0, c.color.body); grad.addColorStop(1, shade(c.color.body, 28));
  ctx.fillStyle = grad;
  roundRect(-27, -13.5, 54, 27, 9); ctx.fill();
  ctx.fillStyle = c.color.trim; roundRect(-4, -9.5, 17, 19, 5); ctx.fill(); // cockpit
  ctx.fillStyle = '#1d2733'; roundRect(1, -7, 10, 14, 4); ctx.fill(); // driver canopy
  ctx.fillStyle = c.color.body; ctx.fillRect(-29, -15, 7, 30); // rear wing
  ctx.fillStyle = '#f7f7f7'; ctx.fillRect(24, -11, 4.6, 22); // nose stripe
  ctx.fillStyle = '#fff'; ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(c.i === 0 ? '1' : String(c.i + 1), -13, 4);
  if (c.boost > 0) {
    // layered boost flame: a wide orange tongue with a bright yellow core,
    // both flickering — the spark particles themselves are spawned in stepCar
    const flick = Math.random() * 9;
    ctx.fillStyle = 'rgba(255,120,20,0.75)';
    ctx.beginPath(); ctx.moveTo(-30, -7.5); ctx.lineTo(-30 - 17 - flick, 0); ctx.lineTo(-30, 7.5); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,214,90,0.95)';
    ctx.beginPath(); ctx.moveTo(-30, -4); ctx.lineTo(-30 - 10 - flick * 0.6, 0); ctx.lineTo(-30, 4); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  if (c.i === 0 && mode === 'race') {
    ctx.save(); ctx.translate(c.x, c.y - 34);
    ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(-7, -4); ctx.lineTo(7, -4); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, (n >> 16) + amt), g = Math.min(255, ((n >> 8) & 255) + amt), b = Math.min(255, (n & 255) + amt);
  return `rgb(${r},${g},${b})`;
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function drawSkidsAndPuffs(dt) {
  // skid marks fade out as their life runs down instead of vanishing
  for (const s of skids) {
    ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.a);
    ctx.fillStyle = `rgba(20,20,24,${(0.34 * Math.min(1, s.life / 2.5)).toFixed(3)})`;
    ctx.fillRect(-9, -13, 15, 4.6); ctx.fillRect(-9, 8.4, 15, 4.6);
    ctx.restore();
  }
  for (const p of puffs) {
    ctx.save(); ctx.globalAlpha = 0.30 * (p.life / p.max);
    ctx.fillStyle = '#f4f1ea'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r + (p.max - p.life) * 22, 0, 6.29); ctx.fill();
    ctx.restore();
  }
  // boost sparks: short bright streaks that cool as they die
  for (const sp of sparks) {
    const f = sp.life / sp.max;
    ctx.save();
    ctx.globalAlpha = 0.9 * f;
    ctx.strokeStyle = `hsl(${sp.hue},100%,${55 + 25 * f}%)`;
    ctx.lineWidth = 2.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(sp.x, sp.y); ctx.lineTo(sp.x - sp.vx * 0.045, sp.y - sp.vy * 0.045); ctx.stroke();
    ctx.restore();
  }
}
function fmtTime(s) {
  if (!isFinite(s) || s <= 0) return '0:00.0';
  const m = Math.floor(s / 60), ss = s - m * 60;
  return `${m}:${ss.toFixed(1).padStart(4, '0')}`;
}
function drawHUD() {
  const p = player();
  ctx.save();
  // top bar
  ctx.fillStyle = 'rgba(10,18,28,0.72)'; ctx.fillRect(0, 0, WORLD.w, 64);
  ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 30px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('LANTERN BAY GRAND PRIX', 26, 42);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 27px system-ui, sans-serif'; ctx.textAlign = 'center';
  const lapShown = Math.min(Math.max(p.lap, 1), TOTAL_LAPS);
  ctx.fillText(`LAP ${lapShown}/${TOTAL_LAPS}`, WORLD.w / 2 - 130, 42);
  ctx.fillText(`POS ${positionOf(p)}/${cars.length}`, WORLD.w / 2 + 60, 42);
  ctx.fillStyle = '#9fd8ff'; ctx.fillText(fmtTime(raceTime), WORLD.w / 2 + 260, 42);
  // speed readout
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(10,18,28,0.72)'; roundRect(WORLD.w - 268, WORLD.h - 118, 242, 92, 14); ctx.fill();
  const kmh = Math.round((p.speedMag || 0) * 0.62);
  ctx.fillStyle = p.boost > 0 ? '#ffb300' : '#fff';
  ctx.font = 'bold 54px system-ui, sans-serif';
  ctx.fillText(String(kmh), WORLD.w - 108, WORLD.h - 52);
  ctx.font = 'bold 19px system-ui, sans-serif'; ctx.fillStyle = '#cfe6f5';
  ctx.fillText('km/h', WORLD.w - 38, WORLD.h - 52);
  // last/best lap + controls
  ctx.textAlign = 'left'; ctx.font = '600 19px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillStyle = 'rgba(10,18,28,0.55)'; roundRect(22, WORLD.h - 106, 640, 80, 12); ctx.fill();
  ctx.fillStyle = '#eaf4fb';
  ctx.fillText('↑ throttle · ↓ brake · ←→ steer · SPACE drift', 40, WORLD.h - 72);
  const lapLine = lastLapDur > 0
    ? `Last lap ${fmtTime(lastLapDur)} · Best lap ${fmtTime(bestLap)} · M sound · R restart`
    : 'Mouse: hold + point to drive · M sound · R restart';
  ctx.fillText(lapLine, 40, WORLD.h - 42);
  ctx.restore();
  if (mode !== 'title') { drawTower(); drawMinimap(); }
  if (mode === 'count' || goT > 0) drawStartLights();
}
function drawTower() {
  // live position tower, bottom-right above the speed readout: every car in
  // race order with its colour chip, name and gap to the car ahead
  const order = [...cars].sort((a, b) => raceScore(b) - raceScore(a));
  const rowH = 27, w = 216, h = order.length * rowH + 34;
  const x = WORLD.w - w - 26, y = WORLD.h - 150 - h;
  const avgLen = LINE.total / LINE.pts.length;
  ctx.save();
  ctx.fillStyle = 'rgba(10,18,28,0.72)'; roundRect(x, y, w, h, 12); ctx.fill();
  ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 15px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('POSITIONS', x + 14, y + 22);
  ctx.font = '600 16.5px system-ui, sans-serif';
  order.forEach((c, k) => {
    const ry = y + 34 + k * rowH;
    if (c.i === 0) { ctx.fillStyle = 'rgba(255,211,77,0.16)'; roundRect(x + 5, ry - 16, w - 10, rowH - 2, 6); ctx.fill(); }
    ctx.fillStyle = '#cfe6f5'; ctx.fillText(String(k + 1), x + 14, ry + 3);
    ctx.fillStyle = c.color.body; roundRect(x + 34, ry - 10, 16, 13, 3); ctx.fill();
    ctx.fillStyle = c.i === 0 ? '#ffd34d' : '#fff';
    ctx.fillText(c.color.name, x + 58, ry + 3);
    ctx.fillStyle = '#9fd8ff'; ctx.textAlign = 'right';
    if (c.finished) ctx.fillText(fmtTime(c.finishTime), x + w - 12, ry + 3);
    else if (k === 0) ctx.fillText(`LAP ${Math.min(Math.max(c.lap, 1), TOTAL_LAPS)}`, x + w - 12, ry + 3);
    else ctx.fillText(`+${Math.max(0, Math.round((totalProg(order[k - 1]) - totalProg(c)) * avgLen))} m`, x + w - 12, ry + 3);
    ctx.textAlign = 'left';
  });
  ctx.restore();
}
function drawMinimap() {
  // the whole circuit in miniature, top-right, with a dot for every car
  const scale = 0.105, w = WORLD.w * scale, h = WORLD.h * scale;
  const x = WORLD.w - w - 24, y = 78;
  ctx.save();
  ctx.fillStyle = 'rgba(10,18,28,0.66)'; roundRect(x - 10, y - 8, w + 20, h + 26, 12); ctx.fill();
  ctx.translate(x, y); ctx.scale(scale, scale);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.strokeStyle = '#e8cf9a'; ctx.lineWidth = 26;
  ctx.beginPath(); LINE.pts.forEach((p, i) => { i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }); ctx.closePath(); ctx.stroke();
  ctx.strokeStyle = '#454a52'; ctx.lineWidth = 15;
  ctx.beginPath(); LINE.pts.forEach((p, i) => { i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }); ctx.closePath(); ctx.stroke();
  ctx.restore();
  ctx.save();
  for (const c of cars) {
    const dx = x + c.x * scale, dy = y + c.y * scale;
    ctx.fillStyle = c.color.body;
    ctx.beginPath(); ctx.arc(dx, dy, c.i === 0 ? 6 : 5, 0, 6.29); ctx.fill();
    if (c.i === 0) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(dx, dy, 8, 0, 6.29); ctx.stroke(); }
  }
  ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.font = '600 12.5px system-ui, sans-serif'; ctx.textAlign = 'right';
  ctx.fillText('TRACK MAP', x + w, y + h + 15);
  ctx.restore();
}
function drawStartLights() {
  // the gantry lights as a HUD panel: reds kindle one by one during the
  // count, then a row of green for the first heartbeat of the race
  const w = 264, h = 74, x = WORLD.w / 2 - w / 2, y = 80;
  const go = mode === 'race' || goT > 0 && mode !== 'count';
  const lit = mode === 'count' ? clamp(Math.floor(4 - countT), 0, 3) : 3;
  ctx.save();
  ctx.fillStyle = 'rgba(8,12,18,0.82)'; roundRect(x, y, w, h, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2; roundRect(x, y, w, h, 14); ctx.stroke();
  for (let k = 0; k < 3; k++) {
    const cx = WORLD.w / 2 + (k - 1) * 62, cy = y + 30;
    ctx.fillStyle = '#2a2f36'; ctx.beginPath(); ctx.arc(cx, cy, 17, 0, 6.29); ctx.fill();
    if (go || k < lit) {
      const col = go ? '#39e75f' : '#ff3b30';
      ctx.save();
      ctx.shadowColor = col; ctx.shadowBlur = 18;
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(cx, cy, 13.5, 0, 6.29); ctx.fill();
      ctx.restore();
    }
  }
  ctx.fillStyle = go ? '#39e75f' : '#ffd34d';
  ctx.font = 'bold 15px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(go ? 'LIGHTS OUT — GO!' : 'ON THE GRID…', WORLD.w / 2, y + h - 10);
  ctx.restore();
}
function drawCenterMessage(big, sub = '') {
  ctx.save(); ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(8,14,22,0.55)'; ctx.fillRect(0, WORLD.h / 2 - 118, WORLD.w, 216);
  ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 74px system-ui, sans-serif';
  ctx.fillText(big, WORLD.w / 2, WORLD.h / 2 - 8);
  if (sub) { ctx.fillStyle = '#fff'; ctx.font = '600 27px system-ui, sans-serif'; ctx.fillText(sub, WORLD.w / 2, WORLD.h / 2 + 46); }
  ctx.restore();
}
function render(t, dt) {
  ctx.save();
  if (camShake > 0) ctx.translate((Math.random() - 0.5) * camShake, (Math.random() - 0.5) * camShake);
  // sunset sky frame around the island (letterbox sea already fills world; add vignette glow)
  drawWorld(t);
  drawSkidsAndPuffs(dt);
  const sorted = [...cars].sort((a, b) => a.y - b.y);
  for (const c of sorted) drawCar(c, t);
  for (const cf of confetti) {
    ctx.save(); ctx.translate(cf.x, cf.y); ctx.rotate(cf.r);
    ctx.fillStyle = `hsl(${cf.hue},85%,60%)`; ctx.fillRect(-6, -3, 12, 6);
    ctx.restore();
  }
  ctx.restore();
  // sunset vignette
  const vg = ctx.createRadialGradient(WORLD.w / 2, WORLD.h / 2, WORLD.h * 0.42, WORLD.w / 2, WORLD.h / 2, WORLD.w * 0.62);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(30,8,20,0.28)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, WORLD.w, WORLD.h);
  if (mode === 'title') drawTitleSky(t);
  drawHUD();
  if (bannerT > 0 && banner) {
    ctx.save(); ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 58px system-ui, sans-serif';
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 14;
    ctx.fillText(banner, WORLD.w / 2, 138);
    ctx.restore();
  }
  if (mode === 'title') drawCenterMessage('LANTERN BAY GRAND PRIX', '3 laps · 4 rivals · boost pads & drift — press ENTER or click to race');
  if (mode === 'count') {
    const n = Math.ceil(countT);
    drawCenterMessage(n > 0 ? String(n) : 'GO!', n > 0 ? 'Sunset start — lights out soon…' : 'Lights out!');
  }
  if (mode === 'done') {
    const p = player();
    const pos = positionOf(p);
    const ord = ['1st', '2nd', '3rd', '4th', '5th'][pos - 1];
    drawCenterMessage(`FINISH — ${ord}!`, `Time ${fmtTime(p.finishTime)} · Best lap ${fmtTime(bestLap)} — press ENTER to race again`);
  }
}
function drawTitleSky(t) {
  // the title screen's sunset: a warm gradient wash across the top of the
  // bay, a low sun with a halo, and its reflection shimmering on the water
  const wash = ctx.createLinearGradient(0, 0, 0, WORLD.h * 0.62);
  wash.addColorStop(0, 'rgba(255,116,44,0.30)');
  wash.addColorStop(0.5, 'rgba(255,72,88,0.13)');
  wash.addColorStop(1, 'rgba(255,72,88,0)');
  ctx.fillStyle = wash; ctx.fillRect(0, 0, WORLD.w, WORLD.h * 0.62);
  const sx = WORLD.w * 0.79, sy = 128;
  const halo = ctx.createRadialGradient(sx, sy, 8, sx, sy, 190);
  halo.addColorStop(0, 'rgba(255,226,150,0.95)');
  halo.addColorStop(0.22, 'rgba(255,186,92,0.55)');
  halo.addColorStop(1, 'rgba(255,150,60,0)');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(sx, sy, 190, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#ffdf9e'; ctx.beginPath(); ctx.arc(sx, sy, 52, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#fff3c4'; ctx.beginPath(); ctx.arc(sx, sy, 40, 0, 6.29); ctx.fill();
  // reflection: broken golden streaks under the sun, breathing with the swell
  ctx.save(); ctx.lineCap = 'round';
  for (let i = 0; i < 12; i++) {
    const y = sy + 66 + i * 26;
    const wob = Math.sin(t * 1.6 + i * 1.9) * 16;
    ctx.strokeStyle = `rgba(255,214,130,${0.34 - i * 0.024})`;
    ctx.lineWidth = 5 - i * 0.28;
    ctx.beginPath(); ctx.moveTo(sx - 62 + i * 4 + wob, y); ctx.lineTo(sx + 62 - i * 4 + wob, y); ctx.stroke();
  }
  ctx.restore();
}

// ---------- shot setups (real renders for screenshots/) ----------
function placeCar(c, frac, lat, speed, angJitter = 0) {
  const p = pointAt(frac, lat);
  c.x = p.x; c.y = p.y; c.ang = p.ang + angJitter; c.idx = p.index; c.prevIdx = p.index;
  c.vx = Math.cos(c.ang) * speed; c.vy = Math.sin(c.ang) * speed; c.speed = speed; c.speedMag = speed;
  c.lapProg = p.index; c.lap = 1;
}
function setupShot(name) {
  gridStart();
  mode = 'race';
  if (name === 'start') {
    // frozen on the grid mid-countdown: two red lights lit, field in place
    mode = 'count'; countT = 1.5; countHold = true;
    raceTime = 0;
  } else if (name === 'play') {
    placeCar(cars[0], 0.455, -14, 300, 0.16);
    placeCar(cars[1], 0.475, 16, 305);
    placeCar(cars[2], 0.425, 8, 285);
    placeCar(cars[3], 0.40, -20, 270);
    placeCar(cars[4], 0.382, 24, 258);
    cars.forEach(c => { c.lap = 2; c.lapProg = LINE.pts.length + c.idx; });
    raceTime = 74.2; lastLapDur = 52.8; bestLap = 52.8;
    // pre-laid drift skids behind the player
    for (let k = 0; k < 16; k++) { const p = pointAt(0.455 - k * 0.0013, -14 + k * 0.35); skids.push({ x: p.x, y: p.y, a: p.ang, life: 9 }); }
    showBanner('LAP 2 — DRIFT!', 999);
  } else if (name === 'chase') {
    placeCar(cars[0], 0.878, 10, 330);
    placeCar(cars[1], 0.888, -14, 335);
    placeCar(cars[2], 0.852, -6, 300);
    placeCar(cars[3], 0.830, 18, 290);
    placeCar(cars[4], 0.806, -24, 276);
    cars.forEach(c => { c.lap = 3; c.lapProg = 2 * LINE.pts.length + (c.idx / LINE.pts.length) * LINE.pts.length; });
    cars[0].boost = 0.6;
    raceTime = 151.6; lastLapDur = 51.4; bestLap = 50.9;
    showBanner('FINAL LAP — TO THE LINE!', 999);
  } else if (name === 'end') {
    placeCar(cars[0], 0.012, -8, 240);
    placeCar(cars[1], 0.985, 14, 300);
    placeCar(cars[2], 0.965, -18, 285);
    placeCar(cars[3], 0.94, 4, 270);
    placeCar(cars[4], 0.918, 20, 256);
    const p = cars[0];
    p.lap = TOTAL_LAPS + 1; p.lapProg = TOTAL_LAPS * LINE.pts.length + 0.012 * LINE.pts.length;
    cars.slice(1).forEach((c, k) => { c.lap = TOTAL_LAPS; c.lapProg = (TOTAL_LAPS - 1) * LINE.pts.length + (0.985 - k * 0.02) * LINE.pts.length; });
    p.finished = true; p.finishTime = 158.4; raceTime = 158.4; bestLap = 51.9; lastLapDur = 52.6;
    mode = 'done';
    for (let i = 0; i < 110; i++) confetti.push({ x: p.x + (Math.random() - 0.5) * 520, y: p.y - 60 + (Math.random() - 0.5) * 220, vx: (Math.random() - 0.5) * 40, vy: 20 + Math.random() * 50, r: Math.random() * 6.28, hue: Math.floor(Math.random() * 360), life: 9 });
  }
}

// ---------- main loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const t = now / 1000;
  if (mode === 'count') {
    const before = Math.ceil(countT);
    if (!countHold) countT -= dt;
    const after = Math.ceil(countT);
    if (after !== before && after > 0) sfx.beep(440, 0.12, 'square', 0.06);
    if (countT <= 0) { mode = 'race'; goT = 0.85; sfx.go(); showBanner('GO!', 0.9); }
  }
  if (goT > 0) goT -= dt;
  if (mode === 'race' || mode === 'count') {
    if (mode === 'race') raceTime += dt;
    if (mode === 'race') {
      drivePlayer(player(), dt);
      for (let i = 1; i < cars.length; i++) driveAI(cars[i], dt);
      // gentle car-to-car push apart
      for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i], b = cars[j];
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (d > 0.01 && d < 40) { const push = (40 - d) * 0.5; a.x -= dx / d * push; a.y -= dy / d * push; b.x += dx / d * push; b.y += dy / d * push; if (i === 0) camShake = Math.min(7, camShake + 1.6); }
      }
    }
  }
  if (bannerT > 0 && bannerT < 900) bannerT -= dt;
  for (const s of skids) s.life -= dt;
  skids = skids.filter(s => s.life > 0);
  for (const p of puffs) p.life -= dt;
  puffs = puffs.filter(p => p.life > 0);
  for (const sp of sparks) { sp.x += sp.vx * dt; sp.y += sp.vy * dt; sp.vx *= 0.92; sp.vy *= 0.92; sp.life -= dt; }
  sparks = sparks.filter(sp => sp.life > 0);
  for (const cf of confetti) { cf.x += cf.vx * dt; cf.y += cf.vy * dt; cf.r += dt * 3; cf.life -= dt; }
  confetti = confetti.filter(c => c.life > 0);
  camShake = Math.max(0, camShake - dt * 22);
  sfx.setEngine(Math.min(1, (player().speedMag || 0) / 430), mode === 'race');
  sfx.setSkid(mode === 'race' && !!player().sliding && Math.abs(player().speed) > 130);
  render(t, dt);
  requestAnimationFrame(frame);
}
if (SHOT) setupShot(SHOT);
window.__lanternBay = { cars: () => cars, mode: () => mode, startRace, setupShot, nearestOnLine, LINE };
requestAnimationFrame(frame);
