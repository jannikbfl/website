// Baut aus der Streckengeometrie die sichtbaren 3D-Objekte.
import * as THREE from 'three';
import { ROAD_HALF_WIDTH, CURB_WIDTH, BARRIER_OFFSET } from './track.js';
import { asphaltTexture, asphaltRoughness, curbTexture, checkerTexture, bannerTexture, radialTexture } from './textures.js';

const ROAD_Y = 0.03;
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

export class TrackScene {
  constructor(renderer, scene, track, theme, descriptor) {
    this.scene = scene;
    this.track = track;
    this.group = new THREE.Group();
    scene.add(this.group);
    const aniso = renderer.capabilities.getMaxAnisotropy();
    const S = track.samples;

    // ---------- Fahrbahn ----------
    const left = [], right = [], vs = [];
    for (const p of S) {
      left.push(new THREE.Vector3(p.x + p.nx * ROAD_HALF_WIDTH, ROAD_Y, p.z + p.nz * ROAD_HALF_WIDTH));
      right.push(new THREE.Vector3(p.x - p.nx * ROAD_HALF_WIDTH, ROAD_Y, p.z - p.nz * ROAD_HALF_WIDTH));
      vs.push(p.s / 16);
    }
    vs.push(track.length / 16);
    const roadTex = asphaltTexture(aniso);
    const road = new THREE.Mesh(
      ribbon(left, right, vs, () => UP, true),
      new THREE.MeshStandardMaterial({
        map: roadTex, roughnessMap: asphaltRoughness(), roughness: theme.key === 'fog' ? 0.62 : 0.82,
        metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
      }),
    );
    road.receiveShadow = true;
    this.group.add(road);

    // ---------- Curbs (nur in Kurven) ----------
    const n = track.count;
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (Math.abs(S[i].curvature) > 1 / 120) {
      for (let k = -8; k <= 8; k++) mask[(i + k + n) % n] = 1;
    }
    this.curbMask = mask;
    const curbMat = new THREE.MeshStandardMaterial({
      map: curbTexture(), roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    const runs = [];
    let start = -1;
    // Läufe finden (zyklisch). Beginne an einer Stelle ohne Curb.
    let first = mask.indexOf(0);
    if (first < 0) first = 0;
    for (let k = 0; k <= n; k++) {
      const i = (first + k) % n;
      if (mask[i] && start < 0) start = k;
      if ((!mask[i] || k === n) && start >= 0) { runs.push([first + start, first + k]); start = -1; }
    }
    for (const [a, b] of runs) {
      for (const side of [1, -1]) {
        const inner = [], outer = [], v = [];
        for (let k = a; k <= b; k++) {
          const p = track.sample(k);
          const o1 = side * ROAD_HALF_WIDTH, o2 = side * (ROAD_HALF_WIDTH + CURB_WIDTH);
          inner.push(new THREE.Vector3(p.x + p.nx * o1, ROAD_Y + 0.035, p.z + p.nz * o1));
          outer.push(new THREE.Vector3(p.x + p.nx * o2, ROAD_Y + 0.06, p.z + p.nz * o2));
          v.push((k - a) * 2 / 3);
        }
        if (inner.length < 2) continue;
        const curb = new THREE.Mesh(ribbon(inner, outer, v, () => UP, false), curbMat);
        curb.receiveShadow = true;
        this.group.add(curb);
      }
    }

    // ---------- Leitplanken ----------
    const railMat = new THREE.MeshStandardMaterial({
      color: 0xc3c9d1, metalness: 0.85, roughness: 0.32, side: THREE.DoubleSide,
    });
    const railV = S.map((p) => p.s / 4).concat([track.length / 4]);
    for (const side of [1, -1]) {
      const off = side * BARRIER_OFFSET;
      const rows = [0.48, 0.66, 0.74, 0.92].map((y, j) => S.map((p) => {
        const o = off + side * (j === 1 || j === 2 ? 0.09 : 0); // gewelltes Profil
        return new THREE.Vector3(p.x + p.nx * o, y, p.z + p.nz * o);
      }));
      const inward = (i) => new THREE.Vector3(-S[i].nx * side, 0, -S[i].nz * side);
      for (let j = 0; j < 3; j++) {
        const mesh = new THREE.Mesh(ribbon(rows[j], rows[j + 1], railV, inward, true), railMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.group.add(mesh);
      }
    }
    // Pfosten
    const postStep = 2; // jeder 2. Stützpunkt ≈ 4 m
    const postCount = Math.ceil(n / postStep) * 2;
    const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 1.0, 0.14),
      new THREE.MeshStandardMaterial({ color: 0x8a9097, metalness: 0.7, roughness: 0.5 }), postCount);
    const m4 = new THREE.Matrix4();
    let pc = 0;
    for (let i = 0; i < n; i += postStep) {
      for (const side of [1, -1]) {
        const p = S[i], o = side * (BARRIER_OFFSET + 0.18);
        m4.makeRotationY(Math.atan2(p.tx, p.tz)).setPosition(p.x + p.nx * o, 0.5, p.z + p.nz * o);
        posts.setMatrixAt(pc++, m4);
      }
    }
    posts.count = pc;
    posts.castShadow = true;
    this.group.add(posts);

    // ---------- Start/Ziel ----------
    const p0 = track.atDistance(0);
    const heading = Math.atan2(p0.tx, p0.tz);
    const startLine = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, 1.8),
      new THREE.MeshStandardMaterial({ map: checkerTexture(14, 2), roughness: 0.7,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }));
    startLine.rotation.order = 'YXZ';
    startLine.rotation.set(-Math.PI / 2, heading, 0);
    startLine.position.set(p0.x, ROAD_Y + 0.01, p0.z);
    startLine.receiveShadow = true;
    this.group.add(startLine);

    // Startplatz-Markierung
    const slotMat = new THREE.MeshBasicMaterial({ color: 0xeeeeee, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    for (const d of [-10, -24]) {
      const g = track.atDistance(d);
      for (const w of [[0, 4.2, 0.25], [-2.1, 0.25, 2.2], [2.1, 0.25, 2.2]]) {
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(w[1], w[2]), slotMat);
        bar.rotation.order = 'YXZ';
        bar.rotation.set(-Math.PI / 2, Math.atan2(g.tx, g.tz), 0);
        bar.position.set(g.x + g.nx * w[0] - g.tx * (w[2] / 2 - 0.1) * (w[0] ? 1 : 0), ROAD_Y + 0.01, g.z + g.nz * w[0] - g.tz * (w[2] / 2 - 0.1) * (w[0] ? 1 : 0));
        this.group.add(bar);
      }
    }

    // Start-/Zielbogen mit Startampel
    const arch = new THREE.Group();
    const span = BARRIER_OFFSET + 1.2;
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x23262d, metalness: 0.6, roughness: 0.4 });
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 8.2, 1.1), frameMat);
      pillar.position.set(side * span, 4.1, 0);
      pillar.castShadow = true;
      arch.add(pillar);
    }
    const banner = bannerTexture('DAILY CIRCUIT', `${descriptor.label}  ·  ${theme.name}  ·  biefel.de`);
    const beamMats = [frameMat, frameMat, frameMat, frameMat,
      new THREE.MeshStandardMaterial({ map: banner, roughness: 0.5, emissive: 0xffffff, emissiveMap: banner, emissiveIntensity: theme.lamps ? 0.55 : 0.12 }),
      new THREE.MeshStandardMaterial({ map: banner, roughness: 0.5, emissive: 0xffffff, emissiveMap: banner, emissiveIntensity: theme.lamps ? 0.55 : 0.12 })];
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 1.1, 1.9, 0.9), beamMats);
    beam.position.y = 8.6;
    beam.castShadow = true;
    arch.add(beam);
    // Ampel: 5 Lichter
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
    arch.position.set(p0.x, 0, p0.z);
    arch.rotation.y = heading;
    this.group.add(arch);

    // ---------- Tribüne an der Start-Geraden ----------
    this.buildGrandstand(track);

    // ---------- Laternen & Lichtkegel ----------
    this.buildLamps(track, theme);
  }

  /** Prüft, ob ein Punkt weit genug von allen Streckenteilen weg ist. */
  isClear(x, z, d) {
    const d2 = d * d;
    for (let i = 0; i < this.track.count; i += 3) {
      const p = this.track.samples[i];
      if ((p.x - x) ** 2 + (p.z - z) ** 2 < d2) return false;
    }
    return true;
  }

  buildGrandstand(track) {
    const length = 46, depth = 12;
    for (const side of [1, -1]) {
      const mid = track.atDistance(-30);
      const off = side * (BARRIER_OFFSET + 3 + depth / 2);
      const cx = mid.x + mid.nx * off, cz = mid.z + mid.nz * off;
      // alle vier Ecken + Mitte frei?
      let ok = true;
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) {
        const x = cx + mid.tx * a * length / 2 + mid.nx * b * depth / 2;
        const z = cz + mid.tz * a * length / 2 + mid.nz * b * depth / 2;
        if (!this.isClear(x, z, BARRIER_OFFSET + 2.5)) ok = false;
      }
      if (!ok) continue;
      const stand = new THREE.Group();
      const concrete = new THREE.MeshStandardMaterial({ color: 0x9a9ea6, roughness: 0.9 });
      const seats = new THREE.MeshStandardMaterial({ color: 0x2a62c9, roughness: 0.6 });
      const steps = 6;
      for (let k = 0; k < steps; k++) {
        const h = 0.9 * (k + 1);
        const step = new THREE.Mesh(new THREE.BoxGeometry(length, h, depth / steps), k % 2 ? seats : concrete);
        // Stufen steigen vom Streckenrand weg an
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
      // Fahnen
      const flagCols = [0xe63946, 0xf1c40f, 0x2ecc71, 0x3498db, 0xffffff];
      for (let f = 0; f < 7; f++) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4), frameLike());
        pole.position.set(-length / 2 + 3 + f * (length - 6) / 6, 11.7, -depth / 2);
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.9),
          new THREE.MeshStandardMaterial({ color: flagCols[f % flagCols.length], side: THREE.DoubleSide }));
        flag.position.set(pole.position.x + 0.72, 13.2, -depth / 2);
        stand.add(pole, flag);
      }
      stand.position.set(cx, 0, cz);
      // lokale -z-Achse zeigt zur Strecke
      stand.rotation.y = Math.atan2(-mid.nx * side, -mid.nz * side) + Math.PI;
      this.group.add(stand);
      break;
    }
    function frameLike() { return new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.8, roughness: 0.3 }); }
  }

  buildLamps(track, theme) {
    const spacing = 46;
    const count = Math.floor(track.length / spacing);
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 9, 8);
    poleGeo.translate(0, 4.5, 0);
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
    let c = 0;
    for (let k = 0; k < count; k++) {
      const smp = track.atDistance(k * spacing + 20);
      const side = k % 2 ? 1 : -1;
      const off = side * (BARRIER_OFFSET + 2.2);
      const x = smp.x + smp.nx * off, z = smp.z + smp.nz * off;
      // Arm zeigt zur Fahrbahn
      const yaw = Math.atan2(-smp.nx * side, -smp.nz * side);
      q.setFromAxisAngle(UP, yaw);
      poles.setMatrixAt(c, m.compose(p.set(x, 0, z), q, s));
      arms.setMatrixAt(c, m.compose(p.set(x, 8.9, z), q, s));
      const hx = x - smp.nx * side * 3.1, hz = z - smp.nz * side * 3.1;
      heads.setMatrixAt(c, m.compose(p.set(hx, 8.8, hz), q, s));
      if (pools) {
        const lq = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
        pools.setMatrixAt(c, m.compose(p.set(hx - smp.nx * side * 7, ROAD_Y + 0.02, hz - smp.nz * side * 7), lq, new THREE.Vector3(26, 26, 1)));
      }
      c++;
    }
    for (const mesh of [poles, arms, heads]) { mesh.castShadow = true; this.group.add(mesh); }
    if (pools) { pools.renderOrder = 2; this.group.add(pools); }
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
