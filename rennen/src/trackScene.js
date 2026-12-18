// Baut aus der Streckengeometrie die sichtbaren 3D-Objekte: Straße, Brücken, Start/Ziel, Deko.
import * as THREE from 'three';
import { ROAD_HALF_WIDTH, CURB_WIDTH } from './track.js';
import { BRIDGE_RAIL } from './physics.js';
import { asphaltTexture, asphaltRoughness, curbTexture, checkerTexture, bannerTexture, radialTexture } from './textures.js';

const ROAD_Y = 0.03;                 // Fahrbahn leicht über der Straßenhöhe der Strecke
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Erzeugt einen Streifen zwischen zwei Punktreihen.
 * faceDir(i) liefert die gewünschte Richtung der Flächennormale – bei Bedarf wird die
 * Dreiecksreihenfolge umgedreht.
 */
function ribbon(rowA, rowB, vs, faceDir, closed, uA = 0, uB = 1) {
  const rows = rowA.length + (closed ? 1 : 0);
  const pos = new Float32Array(rows * 2 * 3);
  const uv = new Float32Array(rows * 2 * 2);
  for (let r = 0; r < rows; r++) {
    const i = r % rowA.length;
    const a = rowA[i], b = rowB[i];
    pos.set([a.x, a.y, a.z, b.x, b.y, b.z], r * 6);
    uv.set([uA, vs[r] ?? vs[i], uB, vs[r] ?? vs[i]], r * 4);
  }
  // Wickelreihenfolge am ersten Viereck prüfen
  const a0 = rowA[0], b0 = rowB[0], a1 = rowA[1 % rowA.length];
  const n = new THREE.Vector3().subVectors(b0, a0).cross(new THREE.Vector3().subVectors(a1, a0));
  const flip = n.dot(faceDir(0)) < 0;
  const idx = [];
  for (let r = 0; r < rows - 1; r++) {
    const a = r * 2, b = r * 2 + 1, c = r * 2 + 2, d = r * 2 + 3;
    if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function atP(p, off, dy = 0) {
  return new THREE.Vector3(p.x + p.nx * off, p.y + dy, p.z + p.nz * off);
}

function shadowed(mesh) {
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Zusammenhängende Abschnitte [a, b] mit mask[i] = 1. */
function runsOf(mask) {
  const runs = [];
  let start = -1;
  for (let i = 0; i <= mask.length; i++) {
    const on = i < mask.length && mask[i];
    if (on && start < 0) start = i;
    if (!on && start >= 0) { runs.push([start, i - 1]); start = -1; }
  }
  return runs;
}

export class TrackScene {
  constructor(renderer, scene, world, theme, descriptor) {
    const track = world.track;
    this.scene = scene;
    this.world = world;
    this.track = track;
    this.group = new THREE.Group();
    scene.add(this.group);
    const aniso = renderer.capabilities.getMaxAnisotropy();
    const S = track.samples;
    const n = track.count;
    const at = (p, off, dy = 0) => new THREE.Vector3(p.x + p.nx * off, p.y + dy, p.z + p.nz * off);

    // ---------- Fahrbahn ----------
    const left = S.map((p) => at(p, ROAD_HALF_WIDTH, ROAD_Y));
    const right = S.map((p) => at(p, -ROAD_HALF_WIDTH, ROAD_Y));
    const vs = S.map((p) => p.s / 16);
    const road = new THREE.Mesh(
      ribbon(left, right, vs, () => UP, false),
      new THREE.MeshStandardMaterial({
        map: asphaltTexture(aniso), roughnessMap: asphaltRoughness(), roughness: theme.key === 'fog' ? 0.62 : 0.82,
        metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
      }),
    );
    road.receiveShadow = true;
    this.group.add(road);

    // ---------- Curbs (nur in Kurven, nicht auf Brücken) ----------
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (Math.abs(S[i].curvature) > 1 / 120) {
      for (let k = Math.max(0, i - 8); k <= Math.min(n - 1, i + 8); k++) mask[k] = 1;
    }
    for (let i = 0; i < n; i++) if (S[i].bridge) mask[i] = 0;
    this.curbMask = mask;
    const curbMat = new THREE.MeshStandardMaterial({
      map: curbTexture(), roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    for (const [a, b] of runsOf(mask)) {
      for (const side of [1, -1]) {
        const inner = [], outer = [], v = [];
        for (let k = a; k <= b; k++) {
          const p = S[k];
          inner.push(at(p, side * ROAD_HALF_WIDTH, ROAD_Y + 0.035));
          outer.push(at(p, side * (ROAD_HALF_WIDTH + CURB_WIDTH), ROAD_Y + 0.06));
          v.push((k - a) * 2 / 3);
        }
        if (inner.length < 2) continue;
        const curb = new THREE.Mesh(ribbon(inner, outer, v, () => UP, false), curbMat);
        curb.receiveShadow = true;
        this.group.add(curb);
      }
    }

    // ---------- Brücken ----------
    this.buildBridges(track, theme);

    // ---------- Start & Ziel ----------
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x23262d, metalness: 0.6, roughness: 0.4 });
    const pStart = track.atDistance(track.startS);
    const pFinish = track.atDistance(track.finishS);
    this.addLine(pStart, checkerTexture(14, 2));
    this.addLine(pFinish, checkerTexture(14, 2));
    // Startplatz-Markierung
    const slotMat = new THREE.MeshBasicMaterial({ color: 0xeeeeee, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    for (const d of [-10, -24]) {
      const g = track.atDistance(track.startS + d);
      for (const w of [[0, 4.2, 0.25], [-2.1, 0.25, 2.2], [2.1, 0.25, 2.2]]) {
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(w[1], w[2]), slotMat);
        bar.rotation.order = 'YXZ';
        bar.rotation.set(-Math.PI / 2, Math.atan2(g.tx, g.tz), 0);
        const back = w[0] ? (w[2] / 2 - 0.1) : 0;
        bar.position.set(g.x + g.nx * w[0] - g.tx * back, g.y + ROAD_Y + 0.01, g.z + g.nz * w[0] - g.tz * back);
        this.group.add(bar);
      }
    }
    const subtitle = `${descriptor.label}  ·  ${theme.name}  ·  biefel.de`;
    const startArch = this.buildArch(pStart, 'DAILY CIRCUIT', subtitle, theme, frameMat, true);
    this.group.add(startArch);
    this.group.add(this.buildArch(pFinish, 'ZIEL', subtitle, theme, frameMat, false));

    // ---------- Tribünen an Start und Ziel ----------
    this.buildGrandstand(track, track.startS - 30);
    this.buildGrandstand(track, track.finishS + 8);

    // ---------- Laternen & Lichtkegel ----------
    this.buildLamps(track, theme);

    // ---------- Sprunghügel: Fahnen & Hinweisschild ----------
    this.buildRampMarkers(world);
  }

  addLine(p, tex) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, 1.8),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }));
    line.rotation.order = 'YXZ';
    line.rotation.set(-Math.PI / 2, Math.atan2(p.tx, p.tz), 0);
    line.position.set(p.x, p.y + ROAD_Y + 0.01, p.z);
    line.receiveShadow = true;
    this.group.add(line);
  }

  /** Torbogen über der Strecke; mit Startampel (start=true). */
  buildArch(p, title, subtitle, theme, frameMat, withLights) {
    const arch = new THREE.Group();
    const span = ROAD_HALF_WIDTH + CURB_WIDTH + 2.4;
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 12.2, 1.1), frameMat);
      pillar.position.set(side * span, 2.1, 0);   // reicht 4 m in den Boden (Hanglage)
      pillar.castShadow = true;
      arch.add(pillar);
      this.world.addCollider({ type: 'circle', x: p.x + p.nx * -side * span, z: p.z + p.nz * -side * span, r: 0.8, top: p.y + 8.2 });
    }
    const banner = bannerTexture(title, subtitle);
    const bannerMat = () => new THREE.MeshStandardMaterial({ map: banner, roughness: 0.5, emissive: 0xffffff, emissiveMap: banner, emissiveIntensity: theme.lamps ? 0.55 : 0.12 });
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 1.1, 1.9, 0.9),
      [frameMat, frameMat, frameMat, frameMat, bannerMat(), bannerMat()]);
    beam.position.y = 8.6;
    beam.castShadow = true;
    arch.add(beam);
    if (withLights) {
      this.startLights = [];
      const lightBox = new THREE.Mesh(new THREE.BoxGeometry(6.2, 1.0, 0.5), frameMat);
      lightBox.position.set(0, 7.15, -0.25);
      arch.add(lightBox);
      for (let i = 0; i < 5; i++) {
        const mat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff1a1a, emissiveIntensity: 0, roughness: 0.3 });
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 10), mat);
        bulb.position.set(-2.4 + i * 1.2, 7.15, -0.55);
        arch.add(bulb);
        this.startLights.push(mat);
      }
    }
    arch.position.set(p.x, p.y, p.z);
    arch.rotation.y = Math.atan2(p.tx, p.tz);
    return arch;
  }

  buildBridges(track, theme) {
    const S = track.samples;
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x9a9890, roughness: 0.85 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0xc3c9d1, metalness: 0.85, roughness: 0.32, side: THREE.DoubleSide });
    const mask = S.map((p) => (p.bridge ? 1 : 0));
    const postGeo = new THREE.BoxGeometry(0.12, 1.0, 0.12);
    postGeo.translate(0, 0.5, 0);
    const pillarGeo = new THREE.CylinderGeometry(0.9, 1.1, 1, 10);
    pillarGeo.translate(0, -0.5, 0);
    const postM = [], pillarM = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
    for (const [a, b] of runsOf(mask)) {
      const rows = (off, dy) => { const r = []; for (let k = a; k <= b; k++) r.push(atP(S[k], off, dy)); return r; };
      const v = []; for (let k = a; k <= b; k++) v.push((S[k].s - S[a].s) / 4);
      const outward = (side) => (i) => new THREE.Vector3(S[a + i].nx * side, 0, S[a + i].nz * side);
      const W = BRIDGE_RAIL + 0.3;
      // Gehweg-Streifen, Seitenwände, Unterseite
      for (const side of [1, -1]) {
        this.group.add(shadowed(new THREE.Mesh(ribbon(rows(side * ROAD_HALF_WIDTH, ROAD_Y + 0.12), rows(side * W, ROAD_Y + 0.12), v, () => UP, false), deckMat)));
        this.group.add(shadowed(new THREE.Mesh(ribbon(rows(side * ROAD_HALF_WIDTH, ROAD_Y + 0.12), rows(side * ROAD_HALF_WIDTH, ROAD_Y), v, outward(-side), false), deckMat)));
        this.group.add(shadowed(new THREE.Mesh(ribbon(rows(side * W, ROAD_Y + 0.12), rows(side * W, -1.3), v, outward(side), false), deckMat)));
        // Geländer: zwei Holme
        for (const h of [0.55, 1.0]) {
          this.group.add(shadowed(new THREE.Mesh(ribbon(rows(side * BRIDGE_RAIL, h), rows(side * BRIDGE_RAIL, h + 0.14), v, outward(-side), false), railMat)));
        }
      }
      this.group.add(new THREE.Mesh(ribbon(rows(W, -1.3), rows(-W, -1.3), v, () => UP.clone().negate(), false), deckMat));
      for (let k = a; k <= b; k += 2) {
        const p = S[k];
        for (const side of [1, -1]) {
          const pp = atP(p, side * BRIDGE_RAIL, 0.1);
          postM.push(m4.clone().makeRotationY(Math.atan2(p.tx, p.tz)).setPosition(pp));
        }
      }
      // Pfeiler bis zum Grund
      for (let k = a + 4; k <= b - 4; k += 8) {
        const p = S[k];
        for (const side of [1, -1]) {
          const x = p.x + p.nx * side * (ROAD_HALF_WIDTH - 1), z = p.z + p.nz * side * (ROAD_HALF_WIDTH - 1);
          const top = p.y - 1.2, ground = this.world.groundHeight(x, z) - 0.5;
          if (top - ground < 0.8) continue;
          pillarM.push(new THREE.Matrix4().compose(new THREE.Vector3(x, top, z), q, sc.set(1, top - ground, 1)));
        }
      }
    }
    const inst = (geo, mat, list) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((mm, i) => mesh.setMatrixAt(i, mm));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    };
    inst(postGeo, new THREE.MeshStandardMaterial({ color: 0x8a9097, metalness: 0.7, roughness: 0.5 }), postM);
    inst(pillarGeo, deckMat, pillarM);
  }

  buildGrandstand(track, s) {
    const length = 46, depth = 12;
    const world = this.world;
    const mid = track.atDistance(s);
    for (const side of [1, -1]) {
      const edge = ROAD_HALF_WIDTH + CURB_WIDTH + 3;
      const off = side * (edge + depth / 2);
      const cx = mid.x + mid.nx * off, cz = mid.z + mid.nz * off;
      // Ecken frei von anderen Streckenteilen und Wasser?
      let ok = true;
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) {
        const x = cx + mid.tx * a * length / 2 + mid.nx * b * side * depth / 2;
        const z = cz + mid.tz * a * length / 2 + mid.nz * b * side * depth / 2;
        const pr = track.project(x, z, -1);
        if (Math.abs(pr.s - s) > length && pr.distance < edge + 2) ok = false;
        if (pr.distance < edge - 0.5) ok = false;
        if (world.groundHeight(x, z) < 0.5 || Math.abs(world.groundHeight(x, z) - mid.y) > 6) ok = false;
      }
      if (!ok) continue;
      const stand = new THREE.Group();
      const concrete = new THREE.MeshStandardMaterial({ color: 0x9a9ea6, roughness: 0.9 });
      const seats = new THREE.MeshStandardMaterial({ color: 0x2a62c9, roughness: 0.6 });
      const steps = 6;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(length, 6, depth), concrete);
      foot.position.set(0, -3, 0);
      stand.add(foot);
      for (let k = 0; k < steps; k++) {
        const h = 0.9 * (k + 1);
        const step = new THREE.Mesh(new THREE.BoxGeometry(length, h, depth / steps), k % 2 ? seats : concrete);
        step.position.set(0, h / 2, (-depth / 2 + (k + 0.5) * depth / steps));
        step.castShadow = step.receiveShadow = true;
        stand.add(step);
      }
      const roof = new THREE.Mesh(new THREE.BoxGeometry(length + 2, 0.35, depth + 2),
        new THREE.MeshStandardMaterial({ color: 0xe8e8ec, metalness: 0.4, roughness: 0.4 }));
      roof.position.set(0, 9.5, 0.5);
      roof.castShadow = true;
      stand.add(roof);
      for (const x of [-length / 2, 0, length / 2]) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.4, 9.5, 0.4), concrete);
        col.position.set(x, 4.75, depth / 2 + 0.6);
        stand.add(col);
      }
      const flagCols = [0xe63946, 0xf1c40f, 0x2ecc71, 0x3498db, 0xffffff];
      const poleMat = new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.8, roughness: 0.3 });
      for (let f = 0; f < 7; f++) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4), poleMat);
        pole.position.set(-length / 2 + 3 + f * (length - 6) / 6, 11.7, -depth / 2);
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.9),
          new THREE.MeshStandardMaterial({ color: flagCols[f % flagCols.length], side: THREE.DoubleSide }));
        flag.position.set(pole.position.x + 0.72, 13.2, -depth / 2);
        stand.add(pole, flag);
      }
      stand.position.set(cx, mid.y, cz);
      // lokale -z-Achse zeigt zur Strecke
      const yaw = Math.atan2(-mid.nx * side, -mid.nz * side) + Math.PI;
      stand.rotation.y = yaw;
      this.group.add(stand);
      // Hindernis: lokale x-Achse = Länge
      world.addCollider({ type: 'box', x: cx, z: cz, hx: length / 2 + 0.3, hz: depth / 2 + 0.8,
        ca: Math.cos(yaw), sa: -Math.sin(yaw), top: mid.y + 9.5 });
      break;
    }
  }

  buildLamps(track, theme) {
    const spacing = 46;
    const spots = [];
    for (let k = 0; k * spacing + 20 < track.length; k++) {
      const smp = track.atDistance(k * spacing + 20);
      if (smp.bridge) continue;
      const side = k % 2 ? 1 : -1;
      const off = side * (ROAD_HALF_WIDTH + CURB_WIDTH + 2.6);
      const x = smp.x + smp.nx * off, z = smp.z + smp.nz * off;
      // nicht ins Wasser oder neben ein anderes Streckenstück
      if (this.world.isWater(x, z)) continue;
      const pr = track.project(x, z, smp.index);
      if (pr.distance < ROAD_HALF_WIDTH + CURB_WIDTH + 2) continue;
      spots.push({ smp, side, x, z, y: Math.min(this.world.groundHeight(x, z), smp.y) - 0.3 });
    }
    const count = Math.max(1, spots.length);
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 9.6, 8);
    poleGeo.translate(0, 4.8, 0);
    const armGeo = new THREE.BoxGeometry(0.12, 0.12, 3.2);
    armGeo.translate(0, 0, 1.6);
    const headGeo = new THREE.BoxGeometry(0.6, 0.18, 1.1);
    const metal = new THREE.MeshStandardMaterial({ color: 0x5c6168, metalness: 0.75, roughness: 0.4 });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x333333, emissive: 0xffe2b0, emissiveIntensity: theme.lamps ? 6 : 0.05,
    });
    const poles = new THREE.InstancedMesh(poleGeo, metal, count);
    const arms = new THREE.InstancedMesh(armGeo, metal, count);
    const heads = new THREE.InstancedMesh(headGeo, headMat, count);
    const pools = theme.lamps ? new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: radialTexture('rgba(255,214,150,1)', 'rgba(255,214,150,0)'),
        transparent: true, opacity: theme.key === 'night' ? 0.75 : 0.35, blending: THREE.AdditiveBlending,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), count) : null;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1);
    const lq = new THREE.Quaternion();
    spots.forEach(({ smp, side, x, z, y }, c) => {
      const top = smp.y + 9.2;            // Lampenkopf über der Fahrbahn, egal wie tief der Mast steht
      const yaw = Math.atan2(-smp.nx * side, -smp.nz * side);
      q.setFromAxisAngle(UP, yaw);
      poles.setMatrixAt(c, m.compose(p.set(x, y, z), q, s.set(1, (top - y) / 9.3, 1)));
      s.set(1, 1, 1);
      arms.setMatrixAt(c, m.compose(p.set(x, top - 0.1, z), q, s));
      const hx = x - smp.nx * side * 3.1, hz = z - smp.nz * side * 3.1;
      heads.setMatrixAt(c, m.compose(p.set(hx, top - 0.2, hz), q, s));
      if (pools) {
        // Lichtfleck auf der Straße; folgt der Neigung entlang der Fahrtrichtung
        lq.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
        pools.setMatrixAt(c, m.compose(p.set(hx - smp.nx * side * 4, smp.y + ROAD_Y + 0.05, hz - smp.nz * side * 4), lq, new THREE.Vector3(22, 22, 1)));
      }
      this.world.addCollider({ type: 'circle', x, z, r: 0.25, top: top });
    });
    poles.count = arms.count = heads.count = spots.length;
    if (pools) pools.count = spots.length;
    for (const mesh of [poles, arms, heads]) { mesh.castShadow = true; mesh.computeBoundingSphere(); this.group.add(mesh); }
    if (pools) { pools.renderOrder = 2; pools.computeBoundingSphere(); this.group.add(pools); }
  }

  /** Fahnen an der Absprungkante und ein Hinweisschild am Abzweig. */
  buildRampMarkers(world) {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.6, roughness: 0.4 });
    const flagMat = new THREE.MeshStandardMaterial({ color: 0xff7a00, emissive: 0xff5a00, emissiveIntensity: 0.25, side: THREE.DoubleSide });
    for (const r of world.ramps) {
      const px = -r.dirZ, pz = r.dirX;
      const yaw = Math.atan2(r.dirX, r.dirZ);
      for (const side of [1, -1]) {
        for (const u of [-1, -16]) {
          const x = r.x + r.dirX * u + px * side * 8.6, z = r.z + r.dirZ * u + pz * side * 8.6;
          const y = world.groundHeight(x, z);
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 5), poleMat);
          pole.position.set(x, y + 2.5, z);
          const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.0), flagMat);
          flag.position.set(x + r.dirX * -0.8, y + 4.4, z + r.dirZ * -0.8);
          flag.rotation.y = yaw + Math.PI / 2;
          pole.castShadow = flag.castShadow = true;
          this.group.add(pole, flag);
          world.addCollider({ type: 'circle', x, z, r: 0.15, top: y + 5 });
        }
      }
      // Schild am Anlauf: zeigt zur Straße zurück
      const bx = r.x - r.dirX * 44, bz = r.z - r.dirZ * 44;
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.6),
        new THREE.MeshStandardMaterial({ map: bannerTexture('⤴ SPRUNG', 'Abkürzung über den Fluss'), side: THREE.DoubleSide, roughness: 0.6 }));
      const gy = world.groundHeight(bx + px * 9, bz + pz * 9);
      sign.position.set(bx + px * 9, gy + 2.6, bz + pz * 9);
      sign.rotation.y = yaw + Math.PI;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.9, 0.15), poleMat);
      post.position.set(bx + px * 9, gy + 0.95, bz + pz * 9);
      this.group.add(sign, post);
      world.addCollider({ type: 'circle', x: bx + px * 9, z: bz + pz * 9, r: 0.2, top: gy + 3.4 });
    }
  }

  /** Startampel: n rote Lichter an, oder alle aus (go). */
  setStartLights(n) {
    this.startLights.forEach((m, i) => { m.emissiveIntensity = i < n ? 5 : 0; });
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      for (const mat of [].concat(o.material || [])) {
        for (const k of ['map', 'roughnessMap', 'emissiveMap']) if (mat[k]) mat[k].dispose();
        mat.dispose();
      }
    });
  }
}
