// Daily Circuit – Einstiegspunkt: Szene, Spielablauf, HUD.
import * as THREE from 'three';
import { Random, makeTrackDescriptor, utcDateString } from './rng.js';
import { World, WORLD_SIZE } from './world.js';
import { ROAD_HALF_WIDTH, CURB_WIDTH } from './track.js';
import { Environment, pickTheme } from './environment.js';
import { TrackScene } from './trackScene.js';
import { CarModel, CAR_COLORS } from './car.js';
import { CarPhysics } from './physics.js';
import { SkidMarks, Smoke } from './effects.js';
import { CameraRig } from './camera.js';
import { Input } from './input.js';
import { TouchControls, isTouchDevice } from './touch.js';
import { EngineAudio } from './audio.js';
import { createLeaderboard, sanitizeName } from './leaderboard.js';

const $ = (id) => document.getElementById(id);
const PHYSICS_STEP = 1 / 120;
const START_OFFSET = -12.5; // Startplatz hinter der Startlinie (m)
const FINISH_GATE = ROAD_HALF_WIDTH + CURB_WIDTH + 2.5; // halbe Breite des Zieltors

// ---------------------------------------------------------------- Renderer
const MOBILE = isTouchDevice();
if (MOBILE) document.body.classList.add('is-touch');
// Mobilgeräte: geringere Pixeldichte, kleinere Schattenkarte, gröberes Gelände => flüssige Bildrate.
// (Bäume und Felsen bleiben gleich – sie sind Hindernisse und sollen überall gleich stehen.)
const QUALITY = MOBILE ? { shadowMapSize: 1024, terrainStep: 10 } : { shadowMapSize: 2048, terrainStep: 6 };
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
let pixelRatio = Math.min(window.devicePixelRatio || 1, MOBILE ? 1.5 : 2);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.3, 4200);
const rig = new CameraRig(camera);
const input = new Input();
const touch = new TouchControls(document.getElementById('touch'));
input.touch = touch;
const audio = new EngineAudio();
const leaderboard = createLeaderboard();

let carColor = localStorage.getItem('dc-color') || CAR_COLORS[0].hex;
const car = new CarModel(carColor);
scene.add(car.root);
const skids = new SkidMarks(scene);
const smoke = new Smoke(scene);

// ---------------------------------------------------------------- Spielzustand
const game = {
  state: 'menu',          // menu | countdown | race | finished | paused
  pausedFrom: null,
  descriptor: null,
  track: null,
  world: null,
  env: null,
  trackScene: null,
  physics: null,
  theme: null,
  time: 0,                // Rennzeit (s), nur während 'race'
  maxJump: 0,             // weitester Sprung (m)
  respawnT: 0,            // > 0: Auto ist ins Wasser gefallen und wird gleich zurückgesetzt
  countdownT: 0,
  finishT: 0,
  accumulator: 0,
  saved: false,
};

function fmt(t) {
  if (!isFinite(t)) return '–';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

// ---------------------------------------------------------------- Strecke laden
function loadTrack(descriptor) {
  game.env?.dispose();
  game.trackScene?.dispose();
  const rng = new Random(descriptor.seed);
  const world = new World(rng.fork('world'));
  const track = world.track;
  const theme = pickTheme(rng.fork('theme'));
  game.descriptor = descriptor;
  game.world = world;
  game.track = track;
  game.theme = theme;
  game.env = new Environment(renderer, scene, world, theme, rng.fork('env'), QUALITY);
  game.trackScene = new TrackScene(renderer, scene, world, theme, descriptor);
  game.physics = new CarPhysics(track, world);
  game.physics.curbMask = game.trackScene.curbMask;
  rig.ground = (x, z) => world.groundHeight(x, z);
  car.setHeadlights(theme.headlights, theme.key === 'night' ? 140 : 70);
  smoke.material.uniforms.color.value.set(theme.key === 'night' ? 0x8a90a0 : 0xe4e4e4);
  const fp = track.atDistance(track.finishS);
  game.finishGate = { x: fp.x, z: fp.z, tx: fp.tx, tz: fp.tz, nx: fp.nx, nz: fp.nz };
  buildMinimap(world);
  resetRace();
  updateTrackInfo();
  if (descriptor.mode === 'practice') {
    history.replaceState(null, '', '?seed=' + descriptor.practiceNumber);
  } else {
    history.replaceState(null, '', location.pathname);
  }
}

function resetRace() {
  game.physics.placeAt(game.track.startS + START_OFFSET, 0);
  game.time = 0;
  game.maxJump = 0;
  game.respawnT = 0;
  game.saved = false;
  game.accumulator = 0;
  skids.clear();
  smoke.clear();
  car.sync(game.physics.state, 0.016);
  rig.snapBehind(game.physics.state);
  game.trackScene.setStartLights(0);
}

function updateTrackInfo() {
  const d = game.descriptor, t = game.track, th = game.theme, w = game.world;
  $('menu-trackinfo').innerHTML = `
    <div><span class="k">${d.mode === 'daily' ? 'Daily Track' : 'Übungsstrecke'}</span><span class="v">${d.mode === 'daily' ? d.id : '#' + d.practiceNumber}</span></div>
    <div><span class="k">Track-ID</span><span class="v">${d.short}</span></div>
    <div><span class="k">Strecke</span><span class="v">${(t.raceLength / 1000).toFixed(2)} km · Start → Ziel</span></div>
    <div><span class="k">Stimmung</span><span class="v">${th.icon} ${th.name}</span></div>
    <div><span class="k">Kurven</span><span class="v">${t.cornerCount} · ${t.bridgeCount} ${t.bridgeCount === 1 ? 'Brücke' : 'Brücken'}</span></div>
    <div><span class="k">Höhenunterschied</span><span class="v">${Math.round(t.heightRange)} m</span></div>
    <div><span class="k">Sprunghügel</span><span class="v">${w.ramps.length ? '🚀 Abkürzung über den Fluss!' : 'heute keiner'}</span></div>`;
  $('hud-track-label').textContent = d.mode === 'daily' ? `DAILY ${d.id}` : `ÜBUNG #${d.practiceNumber}`;
  $('hud-track-theme').textContent = `${th.icon} ${th.name} · ${d.short}`;
  $('btn-daily').textContent = d.mode === 'daily' ? '▶ Daily Track fahren' : '📅 Zurück zum Daily Track';
  $('btn-practice').textContent = d.mode === 'daily' ? '🎲 Übungsstrecke (Zufall)' : '▶ Diese Übungsstrecke fahren';
}

// ---------------------------------------------------------------- Minimap
const minimap = { canvas: $('minimap'), base: null, map: null };
function buildMinimap(world) {
  const size = 360, pad = 22;
  const track = world.track;
  // Ausschnitt: Strecke + etwas Rand (quadratisch)
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of track.samples) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const span = Math.min(WORLD_SIZE, Math.max(maxX - minX, maxZ - minZ) + 80);
  const scale = (size - pad * 2) / span;
  // Kartenansicht von oben; x nach links gespiegelt, damit "links" auch links bleibt.
  const map = (x, z) => [size / 2 - (x - cx) * scale, size / 2 - (z - cz) * scale];
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(12,15,22,0.65)';
  ctx.beginPath();
  ctx.roundRect(0, 0, size, size, 28);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.lineJoin = ctx.lineCap = 'round';
  const line = (pts) => {
    ctx.beginPath();
    pts.forEach((p, i) => { const [x, y] = map(p.x, p.z); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  };
  // Fluss
  const RS = world.river.samples;
  const avgHW = RS.reduce((a, p) => a + p.halfW, 0) / RS.length;
  ctx.strokeStyle = 'rgba(70,150,230,0.75)';
  ctx.lineWidth = Math.max(4, avgHW * 2 * scale);
  line(RS); ctx.stroke();
  // Strecke
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 15; line(track.samples); ctx.stroke();
  ctx.strokeStyle = '#e9edf3'; ctx.lineWidth = 7; line(track.samples); ctx.stroke();
  // Sprunghügel: Pfeil über den Fluss
  for (const r of world.ramps) {
    const [x0, y0] = map(r.x - r.dirX * 20, r.z - r.dirZ * 20);
    const [x1, y1] = map(r.x + r.dirX * 38, r.z + r.dirZ * 38);
    ctx.strokeStyle = '#ff8a1f'; ctx.lineWidth = 5; ctx.setLineDash([9, 7]);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.setLineDash([]);
    const ang = Math.atan2(y1 - y0, x1 - x0);
    ctx.fillStyle = '#ff8a1f';
    ctx.beginPath();
    ctx.moveTo(x1 + Math.cos(ang) * 8, y1 + Math.sin(ang) * 8);
    ctx.lineTo(x1 + Math.cos(ang + 2.4) * 12, y1 + Math.sin(ang + 2.4) * 12);
    ctx.lineTo(x1 + Math.cos(ang - 2.4) * 12, y1 + Math.sin(ang - 2.4) * 12);
    ctx.fill();
  }
  // Start (grün) und Ziel (Schachbrett)
  const mark = (s, color, checker) => {
    const p = track.atDistance(s);
    const [x, y] = map(p.x, p.z);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(-p.nz, -p.nx));
    if (checker) {
      for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) {
        ctx.fillStyle = (i + j) % 2 ? '#111' : '#fff';
        ctx.fillRect(-15 + i * 5, -5 + j * 5, 5, 5);
      }
    } else {
      ctx.fillStyle = color;
      ctx.fillRect(-14, -4, 28, 8);
    }
    ctx.restore();
  };
  mark(track.startS, '#3ddc84', false);
  mark(track.finishS, null, true);
  ctx.restore();
  minimap.base = c;
  minimap.map = map;
}
function drawMinimap() {
  const ctx = minimap.canvas.getContext('2d');
  ctx.clearRect(0, 0, 360, 360);
  ctx.drawImage(minimap.base, 0, 0);
  const st = game.physics.state;
  const [x, y] = minimap.map(st.x, st.z);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-st.heading + Math.PI);
  ctx.fillStyle = carColor;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, 16); ctx.lineTo(10, -10); ctx.lineTo(-10, -10); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------- Bestenliste
function renderBoard(el, list, highlight) {
  el.innerHTML = '';
  if (!list.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Noch keine Zeiten – sei die/der Erste!';
    el.appendChild(li);
    return;
  }
  for (const r of list) {
    const li = document.createElement('li');
    if (highlight && r.name === highlight.name && Math.abs(r.timeMs - highlight.timeMs) < 1) li.classList.add('me');
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = r.name;
    const t = document.createElement('span');
    t.className = 'mono';
    t.textContent = fmt(r.timeMs / 1000);
    li.append(n, t);
    el.appendChild(li);
  }
}

async function refreshMenuBoard() {
  const today = utcDateString();
  $('board-date').textContent = today;
  $('menu-board-source').textContent = 'Lade…';
  const { list, source } = await leaderboard.top(today, 10);
  renderBoard($('menu-board'), list);
  $('menu-board-source').textContent = `Speicherort: ${source}`;
}

async function refreshFinishBoard(highlight) {
  const id = game.descriptor.id;
  $('fin-board-date').textContent = id;
  const { list, source } = await leaderboard.top(id, 10);
  renderBoard($('fin-board'), list, highlight);
  $('fin-board-source').textContent = `Speicherort: ${source}`;
}

// ---------------------------------------------------------------- Zustandswechsel
function show(id, on) { $(id).classList.toggle('hidden', !on); }

function toMenu() {
  game.state = 'menu';
  input.enabled = false;
  resetRace();
  show('menu', true); show('pause', false); show('finish', false); show('hud', false); show('btn-pause', false);
  setRaceControls(false);
  refreshMenuBoard();
}

function startCountdown() {
  audio.unlock();
  resetRace();
  game.state = 'countdown';
  game.countdownT = 0;
  game.lastCount = null;
  input.enabled = true;
  show('menu', false); show('pause', false); show('finish', false); show('hud', true); show('btn-pause', true);
  setRaceControls(true);
  document.activeElement?.blur?.();
}

function pause() {
  if (game.state !== 'race' && game.state !== 'countdown') return;
  game.pausedFrom = game.state;
  game.state = 'paused';
  show('pause', true);
  setRaceControls(false);
  audio.ctx?.suspend();
}

function resume() {
  if (game.state !== 'paused') return;
  game.state = game.pausedFrom;
  show('pause', false);
  setRaceControls(true);
  audio.unlock();
}

/** Touch-Pedale und Reset-Knopf nur während der Fahrt zeigen. */
function setRaceControls(on) {
  touch.setActive(on && document.body.classList.contains('is-touch'));
  show('btn-reset', on);
}

function resetCar() {
  if (game.state !== 'race') return;
  game.physics.resetToTrack();
  game.respawnT = 0;
  rig.snapBehind(game.physics.state);
  skids.last = [null, null];
}

function finishRace() {
  game.state = 'finished';
  setRaceControls(false);
  game.finishT = 0;
  $('fin-total').textContent = fmt(game.time);
  $('fin-jump').textContent = game.maxJump >= 10 ? `${Math.round(game.maxJump)} m` : '–';
  const daily = game.descriptor.mode === 'daily';
  show('fin-form', daily);
  show('fin-practice-note', !daily);
  show('fin-board-card', daily);
  $('fin-name').value = localStorage.getItem('dc-name') || '';
  $('fin-status').textContent = leaderboard.online
    ? 'Deine Zeit wird in der weltweiten Tages-Bestenliste gespeichert.'
    : 'Die Bestenliste wird lokal in diesem Browser gespeichert.';
  $('fin-save').disabled = false;
  if (daily) refreshFinishBoard();
}

// ---------------------------------------------------------------- UI-Verdrahtung
$('btn-daily').addEventListener('click', () => {
  if (game.descriptor.mode !== 'daily' || game.descriptor.id !== utcDateString()) {
    loadTrack(makeTrackDescriptor('daily'));
  }
  startCountdown();
});
$('btn-practice').addEventListener('click', () => {
  if (game.descriptor.mode !== 'practice') loadTrack(makeTrackDescriptor('practice'));
  startCountdown();
});
$('btn-resume').addEventListener('click', resume);
$('btn-restart').addEventListener('click', startCountdown);
$('btn-tomenu').addEventListener('click', toMenu);
$('btn-again').addEventListener('click', startCountdown);
$('btn-fin-menu').addEventListener('click', toMenu);
$('btn-pause').addEventListener('click', pause);
$('btn-reset').addEventListener('click', resetCar);
const root = document.documentElement;
if (root.requestFullscreen || root.webkitRequestFullscreen) {
  show('btn-fullscreen', true);
  $('btn-fullscreen').addEventListener('click', () => {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    } else {
      const req = root.requestFullscreen || root.webkitRequestFullscreen;
      Promise.resolve(req.call(root, { navigationUI: 'hide' }))
        .then(() => screen.orientation?.lock?.('landscape').catch(() => {}))
        .catch(() => {});
    }
  });
}
const autoGas = $('opt-autogas');
autoGas.checked = touch.autoGas;
autoGas.addEventListener('change', () => touch.setAutoGas(autoGas.checked));
// Hybrid-Geräte (Laptop mit Touchscreen): Touch-Modus beim ersten Fingertipp einschalten.
window.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' && !document.body.classList.contains('is-touch')) {
    document.body.classList.add('is-touch');
    if (game.state === 'race' || game.state === 'countdown') setRaceControls(true);
  }
});
$('btn-camera').addEventListener('click', () => rig.toggle());
const muteBtn = $('btn-mute');
const syncMute = () => { muteBtn.textContent = audio.muted ? '🔇' : '🔊'; };
muteBtn.addEventListener('click', () => { audio.unlock(); audio.setMuted(!audio.muted); syncMute(); });
syncMute();

const swatches = $('color-swatches');
for (const c of CAR_COLORS) {
  const b = document.createElement('button');
  b.style.background = c.hex;
  b.title = c.name;
  b.setAttribute('aria-label', c.name);
  if (c.hex === carColor) b.classList.add('active');
  b.addEventListener('click', () => {
    carColor = c.hex;
    car.setColor(c.hex);
    localStorage.setItem('dc-color', c.hex);
    swatches.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
  });
  swatches.appendChild(b);
}

$('fin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (game.saved) return;
  const name = sanitizeName($('fin-name').value);
  if (!name) { $('fin-status').textContent = 'Bitte einen Namen eingeben.'; return; }
  game.saved = true;
  $('fin-save').disabled = true;
  localStorage.setItem('dc-name', name);
  $('fin-status').textContent = 'Speichere…';
  const timeMs = Math.round(game.time * 1000);
  const { entry, error } = await leaderboard.submit(game.descriptor.id, {
    name, timeMs, bestLapMs: timeMs, laps: 1,
  });
  $('fin-status').textContent = error
    ? 'Online-Speichern fehlgeschlagen – Zeit wurde lokal gespeichert.'
    : 'Gespeichert! ✔';
  refreshFinishBoard(entry);
});

input.on('press', (code, e) => {
  audio.unlock();
  if (e.target instanceof HTMLInputElement) return;
  if (code === 'KeyC') rig.toggle();
  else if (code === 'KeyM') { audio.setMuted(!audio.muted); syncMute(); }
  else if (code === 'Escape' || code === 'KeyP') {
    if (game.state === 'paused') resume(); else pause();
  } else if (code === 'KeyR') {
    resetCar();
  } else if (code === 'Enter') {
    if (game.state === 'finished') startCountdown();
    else if (game.state === 'menu') $('btn-daily').click();
  }
});
document.addEventListener('pointerdown', () => audio.unlock(), { once: false });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

// ---------------------------------------------------------------- Meldungen
let msgTimer = 0;
function message(text, warn = false, seconds = 1.6) {
  const el = $('message');
  el.textContent = text;
  el.classList.toggle('warn', warn);
  el.classList.add('show');
  msgTimer = seconds;
}

// ---------------------------------------------------------------- Simulation
const idleInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();

function simulate(dt, controls) {
  const ph = game.physics, st = ph.state;
  game.accumulator += dt;
  while (game.accumulator >= PHYSICS_STEP) {
    game.accumulator -= PHYSICS_STEP;
    const px = st.x, pz = st.z;
    const impact = ph.step(game.respawnT > 0 ? idleInput : controls, PHYSICS_STEP);
    if (impact > 1.5) {
      audio.thump(impact);
      rig.addShake(Math.min(0.8, impact / 18));
    }
    if (st.landing > 0 && st.jumpDistance > 12) onLanding(st);
    if (st.inWater && game.respawnT <= 0 && game.state === 'race') {
      game.respawnT = 1.1;
      message('💦 Ins Wasser!', true, 1.4);
      audio.splash();
      for (let i = 0; i < 26; i++) smoke.emit(car.root.position, st.vx * 0.3, st.vz * 0.3, 1);
    }
    if (game.respawnT > 0) {
      game.respawnT -= PHYSICS_STEP;
      if (game.respawnT <= 0) resetCar();
    }
    if (game.state === 'race') {
      const t0 = game.time;
      game.time += PHYSICS_STEP;
      finishLogic(px, pz, st.x, st.z, t0);
      if (game.state !== 'race') break;
    }
  }
}

function onLanding(st) {
  const d = st.jumpDistance;
  game.maxJump = Math.max(game.maxJump, d);
  if (game.state !== 'race' || d < 15) return;
  const shortcut = st.jumpFrom && st.s - st.jumpFrom.s > 120;
  message(shortcut ? `🚀 Abkürzung! Sprung ${Math.round(d)} m` : `Sprung ${Math.round(d)} m`, false, 1.8);
}

/** Ziel: Überfahren der Ziellinie (Ebene quer zur Strecke) innerhalb des Zieltors. */
function finishLogic(x0, z0, x1, z1, t0) {
  const f = game.finishGate;
  const d0 = (x0 - f.x) * f.tx + (z0 - f.z) * f.tz;
  const d1 = (x1 - f.x) * f.tx + (z1 - f.z) * f.tz;
  if (!(d0 < 0 && d1 >= 0)) return;
  const frac = d0 / (d0 - d1);
  const cx = x0 + (x1 - x0) * frac, cz = z0 + (z1 - z0) * frac;
  if (Math.abs((cx - f.x) * f.nx + (cz - f.z) * f.nz) > FINISH_GATE) return;
  game.time = t0 + frac * PHYSICS_STEP;
  finishRace();
}

function updateEffects(dt) {
  const st = game.physics.state;
  const speed = Math.hypot(st.vx, st.vz);
  const onTarmac = st.surface === 'asphalt' || st.surface === 'curb';
  const offroad = st.surface === 'grass' || st.surface === 'dirt';
  let strength = 0;
  if (onTarmac && speed > 3) {
    strength = Math.max(0, (st.slip - 2.2) / 5);
    if (st.handbrake) strength = Math.max(strength, 0.55);
    if (st.braking && speed > 14 && st.forwardSpeed > 0) strength = Math.max(strength, 0.3);
  }
  car.rearWheelWorld(tmpA, tmpB);
  const dx = st.vx / (speed || 1), dz = st.vz / (speed || 1);
  skids.add(0, tmpA, Math.min(1, strength), dx, dz);
  skids.add(1, tmpB, Math.min(1, strength), dx, dz);
  if (strength > 0.3 && Math.random() < strength * dt * 60) {
    smoke.emit(Math.random() < 0.5 ? tmpA : tmpB, st.vx, st.vz, Math.min(1, strength));
  }
  if (offroad && speed > 8 && Math.random() < dt * 20) {
    smoke.emit(Math.random() < 0.5 ? tmpA : tmpB, st.vx, st.vz, 0.35); // Staub auf der Wiese
  }
  smoke.update(dt);
}

function updateHud() {
  const st = game.physics.state;
  const kmh = Math.round(Math.abs(st.forwardSpeed) * 3.6);
  $('hud-speed').textContent = kmh;
  $('hud-gear').textContent = st.gear;
  $('hud-rpm').style.width = Math.min(100, (st.rpm / 7800) * 100).toFixed(1) + '%';
  $('hud-total').textContent = fmt(game.time);
  const rest = Math.max(0, game.track.finishS - st.s);
  $('hud-remaining').textContent = rest > 999 ? `${(rest / 1000).toFixed(2)} km` : `${Math.round(rest)} m`;
  drawMinimap();
}

/** Einfacher Autopilot (Tests/Demo): folgt der Ideallinie mit kurvenabhängigem Tempo. */
function autopilot() {
  const st = game.physics.state, tr = game.track;
  const v = Math.max(0, st.forwardSpeed);
  const target = tr.atDistance(st.s + 9 + v * 0.45);
  let err = Math.atan2(target.x - st.x, target.z - st.z) - st.heading;
  err = Math.atan2(Math.sin(err), Math.cos(err));
  let k = 0;
  for (let d = 0; d < 30 + v * 1.6; d += 4) {
    k = Math.max(k, Math.abs(tr.samples[tr.atDistance(st.s + d).index].curvature));
  }
  const vMax = Math.sqrt(15 / Math.max(k, 1e-4));
  return { throttle: v < vMax ? 1 : 0, brake: v > vMax + 2 ? 1 : 0, steer: Math.max(-1, Math.min(1, err * 3)), handbrake: false };
}

// ---------------------------------------------------------------- Countdown
function updateCountdown(dt) {
  game.countdownT += dt;
  const t = game.countdownT;
  const el = $('countdown');
  const step = t < 1 ? 3 : t < 2 ? 2 : t < 3 ? 1 : t < 3.8 ? 0 : -1;
  if (step !== game.lastCount) {
    game.lastCount = step;
    el.classList.remove('pop', 'go');
    void el.offsetWidth; // Animation neu starten
    if (step > 0) {
      el.textContent = step;
      el.classList.add('pop');
      audio.beep(false);
      game.trackScene.setStartLights([0, 5, 4, 2][step]);
    } else if (step === 0) {
      el.textContent = 'GO!';
      el.classList.add('pop', 'go');
      audio.beep(true);
      game.trackScene.setStartLights(0);
    } else {
      el.textContent = '';
    }
  }
  if (t >= 3 && game.state === 'countdown') {
    game.state = 'race';
    game.time = 0;
  }
}

// ---------------------------------------------------------------- Hauptschleife
let lastFrame = performance.now();
let perfT = 0, perfFrames = 0, slowWindows = 0;

function frame() {
  const now = performance.now();
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  const st = game.physics.state;
  let controls = idleInput;

  if (game.state === 'countdown') {
    updateCountdown(dt);
    const c = input.read(dt);
    // Während des Countdowns nur Gas "anspielen" (Motor heult), Auto steht.
    st.rpm = 900 + c.throttle * 5200;
    audio.update(st.rpm, c.throttle, 0, 0, 'asphalt', true);
    if (game.state === 'race') game.accumulator = 0;
  }
  if (game.state === 'race') {
    if (game.countdownT < 4) updateCountdown(dt);
    controls = game.autopilot ? autopilot() : input.read(dt);
    simulate(dt, controls);
    if (st.wrongWay) message('⚠ Falsche Richtung', true, 0.3);
  } else if (game.state === 'finished') {
    game.finishT += dt;
    simulate(dt, { ...autopilot(), throttle: 0, brake: 0.5 });
    if (game.finishT > 1.2 && $('finish').classList.contains('hidden')) {
      show('finish', true); show('hud', false); show('btn-pause', false);
    }
  }

  if (game.state !== 'paused') {
    car.sync(st, dt);
    if (game.state === 'race' || game.state === 'finished') updateEffects(dt);
    if (game.state === 'menu' || game.state === 'finished') rig.orbit(st, dt);
    else rig.follow(st, dt);
    if (game.state === 'race' || game.state === 'finished') {
      audio.update(st.rpm, controls.throttle, st.slip, Math.hypot(st.vx, st.vz), st.surface, true);
    } else if (game.state === 'menu') {
      audio.update(900, 0, 0, 0, 'asphalt', false);
    }
    if (game.state === 'race' || game.state === 'countdown') updateHud();
  }

  if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0) $('message').classList.remove('show'); }

  game.env.update(car.root.position, camera, game.state === 'paused' ? 0 : dt);
  renderer.render(scene, camera);

  // Adaptive Auflösung: bei dauerhaft < ~50 FPS die Pixeldichte schrittweise senken.
  perfT += dt; perfFrames++;
  if (perfT > 2) {
    const fps = perfFrames / perfT;
    slowWindows = fps < 50 ? slowWindows + 1 : 0;
    if (slowWindows >= 2 && pixelRatio > 1) {
      pixelRatio = Math.max(1, pixelRatio - 0.25);
      renderer.setPixelRatio(pixelRatio);
      onResize();
      slowWindows = 0;
    }
    perfT = 0; perfFrames = 0;
  }
}

function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  rig.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  smoke.setViewportHeight(h * renderer.getPixelRatio(), 70);
}
window.addEventListener('resize', onResize);

// ---------------------------------------------------------------- Start
const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
loadTrack(seedParam && /^\d{1,10}$/.test(seedParam)
  ? makeTrackDescriptor('practice', Number(seedParam))
  : makeTrackDescriptor('daily'));
onResize();
toMenu();
renderer.setAnimationLoop(frame);
requestAnimationFrame(() => $('loading').classList.add('done'));

// Für Tests/Debugging in der Konsole
window.dailyCircuit = {
  game, renderer, scene, camera,
  /** Spult das Rennen mit Autopilot im Zeitraffer vor (nur für Tests). */
  fastForward(seconds) {
    if (game.state === 'countdown') { game.state = 'race'; game.countdownT = 4; game.time = 0; }
    game.autopilot = true;
    for (let t = 0; t < seconds && game.state === 'race'; t += 1 / 60) simulate(1 / 60, autopilot());
    return { state: game.state, time: game.time, s: game.physics.state.s, maxJump: game.maxJump };
  },
};
