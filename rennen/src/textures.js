// Alle Texturen entstehen zur Laufzeit auf <canvas> – keine Bilddateien nötig.
import * as THREE from 'three';
import { mulberry32 } from './rng.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function toTexture(c, { repeat = true, srgb = true, anisotropy = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

function speckle(ctx, w, h, count, rand, colors, maxR = 1.6) {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[(rand() * colors.length) | 0];
    const r = 0.4 + rand() * maxR;
    ctx.fillRect(rand() * w, rand() * h, r, r);
  }
}

/**
 * Asphalt mit Randlinien und gestrichelter Mittellinie.
 * u (Breite) läuft quer über die Fahrbahn, v (Höhe) entlang. Eine Kachel = 16 m Strecke.
 */
export function asphaltTexture(maxAnisotropy) {
  const W = 512, H = 1024;
  const [c, ctx] = canvas(W, H);
  const rand = mulberry32(7);
  ctx.fillStyle = '#3a3c40';
  ctx.fillRect(0, 0, W, H);
  speckle(ctx, W, H, 60000, rand, ['#2c2e31', '#46484c', '#505257', '#35373a', '#5a5b5f'], 1.8);
  // Fahrspuren (abgefahrene, dunklere Bereiche)
  for (const lane of [0.3, 0.7]) {
    const g = ctx.createLinearGradient(W * (lane - 0.12), 0, W * (lane + 0.12), 0);
    g.addColorStop(0, 'rgba(20,20,22,0)');
    g.addColorStop(0.5, 'rgba(20,20,22,0.22)');
    g.addColorStop(1, 'rgba(20,20,22,0)');
    ctx.fillStyle = g;
    ctx.fillRect(W * (lane - 0.12), 0, W * 0.24, H);
  }
  // Ausbesserungsflicken
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = `rgba(30,31,34,${0.25 + rand() * 0.2})`;
    ctx.fillRect(rand() * W * 0.8, rand() * H, 30 + rand() * 90, 20 + rand() * 120);
  }
  // Randlinien (weiß) – 0,25 m bei 14 m Breite
  ctx.fillStyle = '#e8e8e2';
  const edge = W * (0.25 / 14), inset = W * (0.35 / 14);
  ctx.fillRect(inset, 0, edge, H);
  ctx.fillRect(W - inset - edge, 0, edge, H);
  // Mittellinie gestrichelt (3 m Strich, 5 m Lücke)
  const dash = H * (3 / 16);
  ctx.fillRect(W / 2 - edge / 2, H * 0.1, edge * 0.8, dash);
  ctx.fillRect(W / 2 - edge / 2, H * 0.6, edge * 0.8, dash);
  // leichter Abrieb auf den Linien
  ctx.globalAlpha = 0.35;
  speckle(ctx, W, H, 12000, rand, ['#3a3c40', '#2c2e31'], 1.5);
  ctx.globalAlpha = 1;
  const t = toTexture(c);
  t.anisotropy = maxAnisotropy;
  return t;
}

export function asphaltRoughness() {
  const W = 256, H = 256;
  const [c, ctx] = canvas(W, H);
  const rand = mulberry32(11);
  ctx.fillStyle = '#d8d8d8';
  ctx.fillRect(0, 0, W, H);
  speckle(ctx, W, H, 9000, rand, ['#b0b0b0', '#ffffff', '#c4c4c4'], 1.5);
  return toTexture(c, { srgb: false });
}

export function grassTexture(baseHex, maxAnisotropy) {
  const W = 512, H = 512;
  const [c, ctx] = canvas(W, H);
  const rand = mulberry32(3);
  const base = new THREE.Color(baseHex);
  ctx.fillStyle = '#' + base.getHexString();
  ctx.fillRect(0, 0, W, H);
  // Große, weiche Farbflecken
  for (let i = 0; i < 40; i++) {
    const col = base.clone().offsetHSL((rand() - 0.5) * 0.04, (rand() - 0.5) * 0.1, (rand() - 0.5) * 0.08);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(${(col.r * 255) | 0},${(col.g * 255) | 0},${(col.b * 255) | 0},0.5)`);
    g.addColorStop(1, `rgba(${(col.r * 255) | 0},${(col.g * 255) | 0},${(col.b * 255) | 0},0)`);
    const x = rand() * W, y = rand() * H, r = 40 + rand() * 120;
    for (const dx of [-W, 0, W]) for (const dy of [-H, 0, H]) {
      ctx.save();
      ctx.translate(x + dx, y + dy);
      ctx.scale(r, r);
      ctx.fillStyle = g;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
  }
  // Halme
  for (let i = 0; i < 26000; i++) {
    const col = base.clone().offsetHSL((rand() - 0.5) * 0.05, 0, (rand() - 0.55) * 0.22);
    ctx.strokeStyle = '#' + col.getHexString();
    ctx.lineWidth = 1;
    const x = rand() * W, y = rand() * H;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 3, y - 2 - rand() * 4);
    ctx.stroke();
  }
  const t = toTexture(c);
  t.anisotropy = maxAnisotropy;
  return t;
}

/** Curbs: rot/weiße Blöcke, eine Kachel = 2 Blöcke à 1,5 m. */
export function curbTexture() {
  const [c, ctx] = canvas(64, 256);
  ctx.fillStyle = '#d42020';
  ctx.fillRect(0, 0, 64, 128);
  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 128, 64, 128);
  // Schattierung der Kante
  const g = ctx.createLinearGradient(0, 0, 64, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.25)');
  g.addColorStop(0.15, 'rgba(0,0,0,0)');
  g.addColorStop(0.85, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.3)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 256);
  return toTexture(c);
}

export function checkerTexture(cols = 8, rows = 2) {
  const S = 32;
  const [c, ctx] = canvas(cols * S, rows * S);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    ctx.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4';
    ctx.fillRect(x * S, y * S, S, S);
  }
  const t = toTexture(c, { repeat: false });
  t.magFilter = THREE.NearestFilter;
  return t;
}

/** Banner für den Start-/Zielbogen. */
export function bannerTexture(title, subtitle) {
  const [c, ctx] = canvas(1024, 160);
  const g = ctx.createLinearGradient(0, 0, 0, 160);
  g.addColorStop(0, '#16181f');
  g.addColorStop(1, '#0a0b10');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1024, 160);
  // karierte Enden
  for (const x0 of [0, 1024 - 96]) {
    for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
      ctx.fillStyle = (x + y) % 2 ? '#111' : '#eee';
      ctx.fillRect(x0 + x * 32, y * 32, 32, 32);
    }
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 72px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 512, 66);
  ctx.fillStyle = '#f5b301';
  ctx.font = '600 30px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText(subtitle, 512, 126);
  return toTexture(c, { repeat: false });
}

/** Weicher runder Punkt für Rauchpartikel und Lichtkegel. */
export function radialTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)', size = 128) {
  const [c, ctx] = canvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.4, inner.replace(/[\d.]+\)$/, '0.55)'));
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return toTexture(c, { repeat: false });
}

export function barkTexture() {
  const [c, ctx] = canvas(64, 128);
  const rand = mulberry32(5);
  ctx.fillStyle = '#4a3524';
  ctx.fillRect(0, 0, 64, 128);
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = rand() < 0.5 ? '#3a281b' : '#5a4330';
    ctx.fillRect(rand() * 64, rand() * 128, 1 + rand() * 2, 6 + rand() * 20);
  }
  return toTexture(c);
}

/** Kohlefaser-Muster für Splitter/Diffusor/Spoiler. */
export function carbonTexture() {
  const [c, ctx] = canvas(64, 64);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const g = ctx.createLinearGradient(x * 8, y * 8, x * 8 + 8, y * 8 + 8);
    const flip = (x + y) % 2;
    g.addColorStop(0, flip ? '#2a2a2e' : '#141416');
    g.addColorStop(1, flip ? '#141416' : '#2a2a2e');
    ctx.fillStyle = g;
    ctx.fillRect(x * 8, y * 8, 8, 8);
  }
  const t = toTexture(c);
  t.repeat.set(6, 6);
  return t;
}

/** Reifenflanke mit Profilandeutung (für die Lauffläche). */
export function tireTexture() {
  const [c, ctx] = canvas(256, 32);
  ctx.fillStyle = '#18181a';
  ctx.fillRect(0, 0, 256, 32);
  ctx.fillStyle = '#0d0d0e';
  for (let x = 0; x < 256; x += 8) {
    ctx.fillRect(x, 4, 3, 10);
    ctx.fillRect(x + 4, 18, 3, 10);
  }
  return toTexture(c);
}

/** Kachelbare Normal-Map für Wellen (Summe von Sinuswellen mit ganzzahligen Frequenzen). */
export function waterNormalTexture() {
  const S = 256;
  const [c, ctx] = canvas(S, S);
  const img = ctx.createImageData(S, S);
  const rand = mulberry32(11);
  const waves = [];
  for (let i = 0; i < 14; i++) {
    waves.push({ fx: Math.round((rand() - 0.5) * 16), fy: Math.round((rand() - 0.5) * 16) || 1, a: 0.4 + rand(), p: rand() * 6.28 });
  }
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let dx = 0, dy = 0;
      for (const w of waves) {
        const k = (w.fx * x + w.fy * y) / S * Math.PI * 2 + w.p;
        const cs = Math.cos(k) * w.a / Math.hypot(w.fx, w.fy);
        dx += cs * w.fx; dy += cs * w.fy;
      }
      const nx = -dx * 0.05, ny = -dy * 0.05, l = Math.hypot(nx, ny, 1);
      const o = (y * S + x) * 4;
      img.data[o] = (nx / l * 0.5 + 0.5) * 255;
      img.data[o + 1] = (ny / l * 0.5 + 0.5) * 255;
      img.data[o + 2] = (1 / l * 0.5 + 0.5) * 255;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c, { srgb: false });
}

/** Erdboden für Sprunghügel: braun mit Steinchen und Reifenspuren. */
export function dirtTexture(maxAnisotropy) {
  const [c, ctx] = canvas(256, 256);
  const rand = mulberry32(17);
  ctx.fillStyle = '#7a5a3a';
  ctx.fillRect(0, 0, 256, 256);
  speckle(ctx, 256, 256, 5000, rand, ['#6b4d31', '#8a6a46', '#5e4329', '#9a7b55'], 2.2);
  ctx.strokeStyle = 'rgba(40,28,18,0.35)';
  ctx.lineWidth = 6;
  for (const x of [80, 176]) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 256); ctx.stroke(); }
  const t = toTexture(c);
  t.anisotropy = maxAnisotropy;
  return t;
}
