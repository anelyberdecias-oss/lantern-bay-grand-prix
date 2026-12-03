// Lantern Bay Grand Prix — an original top-down sunset island circuit racer.
// 3 laps against 3 rivals on a lighthouse island: drift, boost pads, skid
// marks, a lap counter, a speed readout, race position and a chequered finish
// that ends the race. Keyboard (arrows / WASD) and mouse (hold to steer
// toward the pointer, click = throttle). No network, no libraries.

import { WORLD, TRACK_HALF, TOTAL_LAPS, LINE, BOOST_AT, nearestOnLine, pointAt, pointAtIndex, mulberry } from './track.js';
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
  ];
}
gridStart();
const player = () => cars[0];

// ---------- race state ----------
let mode = 'title'; // title | count | race | done
let countT = 0, raceTime = 0, lastLapTime = 0, bestLap = Infinity, banner = '', bannerT = 0;
let skids = [], puffs = [], confetti = [], camShake = 0;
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
  mode = 'count'; countT = 3.999; raceTime = 0; lastLapTime = 0; bestLap = Infinity;
  skids = []; puffs = []; confetti = [];
  cars.forEach(c => { c.lap = 1; c.lapProg = 0; c.progress = c.idx; c.finished = false; });
  sfx.ensure();
}

// ---------- driving ----------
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
  const top = topBase * c.skill * (curve > 0.5 ? 0.58 : curve > 0.28 ? 0.8 : 1);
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
  const drag = onTrack ? 1 : 0.45;
  if (!onTrack) c.speed = approach(c.speed, c.speed * drag, 480 * dt);
  const fx = Math.cos(c.ang), fy = Math.sin(c.ang);
  const fwd = c.vx * fx + c.vy * fy;
  const sideX = c.vx - fx * fwd, sideY = c.vy - fy * fwd;
  const target = c.speed;
  c.vx = fx * (fwd + (target - fwd) * Math.min(1, 7 * dt)) + sideX * grip;
  c.vy = fy * (fwd + (target - fwd) * Math.min(1, 7 * dt)) + sideY * grip;
  c.x += c.vx * dt; c.y += c.vy * dt;
  c.x = clamp(c.x, 26, WORLD.w - 26); c.y = clamp(c.y, 26, WORLD.h - 26);
  c.speedMag = Math.hypot(c.vx, c.vy);
  // skid marks + drift smoke
  const sliding = Math.hypot(sideX, sideY) > 52 && onTrack;
  if (sliding && isPlayer) {
    c.skid += dt;
    if (c.skid > 0.03) { c.skid = 0; skids.push({ x: c.x - fx * 12, y: c.y - fy * 12, a: c.ang, life: 5 }); if (skids.length > 420) skids.shift(); }
    if (Math.random() < 0.5) puffs.push({ x: c.x - fx * 16, y: c.y - fy * 16, r: 5, life: 0.55, max: 0.55 });
  }
  // lap counting from unwrapped progress
  const lapLen = LINE.pts.length;
  const newLap = Math.floor(c.lapProg / lapLen) + 1;
  if (newLap !== c.lap && c.lapProg > lapLen * 0.5) {
    c.lap = newLap;
    if (isPlayer && mode === 'race') {
      const lt = raceTime - lastLapTime; lastLapTime = raceTime;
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
function positionOf(me) {
  const score = c => (c.lap - 1) * 1e7 + c.lapProg;
  return 1 + cars.filter(c => c !== me && score(c) > score(me)).length;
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
  // sun glitter + waves
  ctx.save(); ctx.globalAlpha = 0.16; ctx.strokeStyle = '#ffe9b0'; ctx.lineWidth = 3;
  for (let i = 0; i < 26; i++) {
    const y = 40 + ((i * 173) % (WORLD.h - 80)), x = (i * 389) % WORLD.w;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 46, y); ctx.stroke();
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
  // rocks in the sea
  for (const r of rocks) {
    ctx.save(); ctx.translate(r.x, r.y); ctx.rotate(r.r);
    ctx.fillStyle = '#7d8a93'; ctx.beginPath(); ctx.ellipse(0, 0, r.s, r.s * 0.62, 0, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#97a5ad'; ctx.beginPath(); ctx.ellipse(-r.s * 0.25, -r.s * 0.2, r.s * 0.5, r.s * 0.3, 0, 0, 6.29); ctx.fill();
    ctx.restore();
  }
  // palms
  for (const p of palms) drawPalm(p);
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
  drawGrandstand();
  drawLighthouse(t);
}
function drawPalm(p) {
  ctx.save(); ctx.translate(p.x, p.y); ctx.scale(p.s, p.s);
  ctx.strokeStyle = '#7a5230'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, 10); ctx.quadraticCurveTo(4, -6, 9, -16); ctx.stroke();
  ctx.strokeStyle = '#2e8b47'; ctx.lineWidth = 4.5;
  for (let k = 0; k < 6; k++) {
    const a = p.r + k * 1.05;
    ctx.beginPath(); ctx.moveTo(9, -16);
    ctx.quadraticCurveTo(9 + Math.cos(a) * 17, -16 + Math.sin(a) * 10 - 5, 9 + Math.cos(a) * 30, -16 + Math.sin(a) * 16 + 6);
    ctx.stroke();
  }
  ctx.restore();
}
function drawGrandstand() {
  // in the infield, facing the start straight
  const x = 600, y = 548;
  ctx.save(); ctx.translate(x, y); ctx.rotate(-0.04);
  ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(-138, -34, 286, 86);
  ctx.fillStyle = '#31435c'; ctx.fillRect(-140, -38, 290, 84);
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
    ctx.fillStyle = 'rgba(255,150,30,0.85)';
    ctx.beginPath(); ctx.moveTo(-31, -6); ctx.lineTo(-31 - 12 - Math.random() * 10, 0); ctx.lineTo(-31, 6); ctx.closePath(); ctx.fill();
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
  for (const s of skids) {
    ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.a);
    ctx.fillStyle = 'rgba(20,20,24,0.34)';
    ctx.fillRect(-9, -13, 15, 4.6); ctx.fillRect(-9, 8.4, 15, 4.6);
    ctx.restore();
  }
  for (const p of puffs) {
    ctx.save(); ctx.globalAlpha = 0.30 * (p.life / p.max);
    ctx.fillStyle = '#f4f1ea'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r + (p.max - p.life) * 22, 0, 6.29); ctx.fill();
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
  ctx.fillText(`POS ${positionOf(p)}/4`, WORLD.w / 2 + 60, 42);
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
  // best lap + controls
  ctx.textAlign = 'left'; ctx.font = '600 19px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillStyle = 'rgba(10,18,28,0.55)'; roundRect(22, WORLD.h - 106, 566, 80, 12); ctx.fill();
  ctx.fillStyle = '#eaf4fb';
  ctx.fillText('↑ throttle · ↓ brake · ←→ steer · SPACE drift', 40, WORLD.h - 72);
  ctx.fillText(bestLap === Infinity ? 'Mouse: hold + point to drive · M sound · R restart' : `Best lap ${fmtTime(bestLap)} · M sound · R restart`, 40, WORLD.h - 42);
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
  drawHUD();
  if (bannerT > 0 && banner) {
    ctx.save(); ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 58px system-ui, sans-serif';
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 14;
    ctx.fillText(banner, WORLD.w / 2, 138);
    ctx.restore();
  }
  if (mode === 'title') drawCenterMessage('LANTERN BAY GRAND PRIX', '3 laps · 3 rivals · boost pads & drift — press ENTER or click to race');
  if (mode === 'count') {
    const n = Math.ceil(countT);
    drawCenterMessage(n > 0 ? String(n) : 'GO!', n > 0 ? 'Sunset start — lights out soon…' : 'Lights out!');
  }
  if (mode === 'done') {
    const p = player();
    const pos = positionOf(p);
    const ord = ['1st', '2nd', '3rd', '4th'][pos - 1];
    drawCenterMessage(`FINISH — ${ord}!`, `Time ${fmtTime(p.finishTime)} · Best lap ${fmtTime(bestLap)} — press ENTER to race again`);
  }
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
    raceTime = 0;
    showBanner('LIGHTS OUT!', 999);
  } else if (name === 'play') {
    placeCar(cars[0], 0.455, -14, 300, 0.16);
    placeCar(cars[1], 0.475, 16, 305);
    placeCar(cars[2], 0.425, 8, 285);
    placeCar(cars[3], 0.40, -20, 270);
    cars[0].lap = 2; cars[0].lapProg = LINE.pts.length + cars[0].idx;
    raceTime = 74.2;
    // pre-laid drift skids behind the player
    for (let k = 0; k < 26; k++) { const p = pointAt(0.455 - k * 0.0016, -14 + k * 0.55); skids.push({ x: p.x, y: p.y, a: p.ang, life: 9 }); }
    showBanner('LAP 2 — DRIFT!', 999);
  } else if (name === 'chase') {
    placeCar(cars[0], 0.935, 10, 330);
    placeCar(cars[1], 0.945, -14, 335);
    placeCar(cars[2], 0.905, -6, 300);
    placeCar(cars[3], 0.885, 18, 290);
    cars.forEach(c => { c.lap = 3; c.lapProg = 2 * LINE.pts.length + (c.idx / LINE.pts.length) * LINE.pts.length; });
    cars[0].boost = 0.6;
    raceTime = 151.6;
    showBanner('FINAL LAP — TO THE LINE!', 999);
  } else if (name === 'end') {
    placeCar(cars[0], 0.012, -8, 240);
    placeCar(cars[1], 0.985, 14, 300);
    placeCar(cars[2], 0.965, -18, 285);
    placeCar(cars[3], 0.94, 4, 270);
    const p = cars[0];
    p.lap = TOTAL_LAPS + 1; p.lapProg = TOTAL_LAPS * LINE.pts.length + 0.012 * LINE.pts.length;
    cars.slice(1).forEach((c, k) => { c.lap = TOTAL_LAPS; c.lapProg = (TOTAL_LAPS - 1) * LINE.pts.length + (0.985 - k * 0.02) * LINE.pts.length; });
    p.finished = true; p.finishTime = 158.4; raceTime = 158.4; bestLap = 51.9;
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
    countT -= dt;
    const after = Math.ceil(countT);
    if (after !== before && after > 0) sfx.beep(440, 0.12, 'square', 0.06);
    if (countT <= 0) { mode = 'race'; sfx.beep(880, 0.3, 'square', 0.07); showBanner('GO!', 0.9); }
  }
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
  for (const p of puffs) p.life -= dt;
  puffs = puffs.filter(p => p.life > 0);
  for (const cf of confetti) { cf.x += cf.vx * dt; cf.y += cf.vy * dt; cf.r += dt * 3; cf.life -= dt; }
  confetti = confetti.filter(c => c.life > 0);
  camShake = Math.max(0, camShake - dt * 22);
  sfx.setEngine(Math.min(1, (player().speedMag || 0) / 430), mode === 'race');
  render(t, dt);
  requestAnimationFrame(frame);
}
if (SHOT) setupShot(SHOT);
window.__lanternBay = { cars: () => cars, mode: () => mode, startRace, setupShot, nearestOnLine, LINE };
requestAnimationFrame(frame);
