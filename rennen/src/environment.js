// Lichtstimmung, Himmel, Gelände, Fluss, Berge, Bäume und Felsen – alles prozedural.
import * as THREE from 'three';
import { WORLD_SIZE, WATER_LEVEL } from './world.js';
import { grassTexture, barkTexture, waterNormalTexture } from './textures.js';

const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Bodenfarben passend zur Lichtstimmung (Helligkeit vom Gras abgeleitet). */
function makePalette(theme) {
  const grass = new THREE.Color(theme.grass);
  const hsl = {};
  grass.getHSL(hsl);
  const l = hsl.l;
  return {
    grass: grass.clone().multiplyScalar(1.25),
    grassDry: grass.clone().offsetHSL(0.03, -0.05, 0.03).multiplyScalar(1.2),
    rock: new THREE.Color().setHSL(0.09, 0.06, Math.min(0.6, l * 1.5 + 0.08)),
    sand: new THREE.Color().setHSL(0.11, 0.32, Math.min(0.75, l * 2.2 + 0.12)),
    mud: new THREE.Color().setHSL(0.1, 0.25, l * 0.7),
  };
}

export const THEMES = {
  day: {
    name: 'Sonniger Tag', icon: '☀️',
    skyTop: '#2f6fc4', skyHorizon: '#bcd6ee', skyBottom: '#56684a',
    sunElevation: 52, sunColor: '#fff2dc', sunIntensity: 3.2, sunSize: 1.0,
    hemiSky: '#cfe4ff', hemiGround: '#4c5a36', hemiIntensity: 1.1,
    fog: { type: 'linear', color: '#c3d9ee', near: 260, far: 1500 },
    grass: '#4b7a2c', mountains: '#5d7590', envIntensity: 1.0, exposure: 1.0,
    trees: ['#2f6b2a', '#3d7a30', '#26592a', '#4a8a36'], stars: 0, lamps: false, headlights: false,
  },
  autumn: {
    name: 'Herbstnachmittag', icon: '🍂',
    skyTop: '#4a78b0', skyHorizon: '#e5d6b8', skyBottom: '#6a5a3a',
    sunElevation: 28, sunColor: '#ffd9a0', sunIntensity: 2.8, sunSize: 1.1,
    hemiSky: '#ffe2bd', hemiGround: '#6a5530', hemiIntensity: 1.0,
    fog: { type: 'linear', color: '#e0d2b6', near: 220, far: 1300 },
    grass: '#6f7a33', mountains: '#7a6f6a', envIntensity: 1.0, exposure: 1.0,
    trees: ['#c2561d', '#d98a1e', '#a93a17', '#8a8f2a', '#e0a82b'], stars: 0, lamps: false, headlights: false,
  },
  sunset: {
    name: 'Sonnenuntergang', icon: '🌇',
    skyTop: '#26335f', skyHorizon: '#ff8d4d', skyBottom: '#3a2a2a',
    sunElevation: 5, sunColor: '#ffad6a', sunIntensity: 2.6, sunSize: 1.8,
    hemiSky: '#ffb38a', hemiGround: '#3a2e2a', hemiIntensity: 0.75,
    fog: { type: 'linear', color: '#d9825a', near: 160, far: 1150 },
    grass: '#4f6528', mountains: '#5a3c4a', envIntensity: 1.0, exposure: 0.95,
    trees: ['#2c4f25', '#3b5a26', '#4a5f2a'], stars: 0.15, lamps: true, headlights: true,
  },
  fog: {
    name: 'Nebelmorgen', icon: '🌫️',
    skyTop: '#9aa4ad', skyHorizon: '#c9ced2', skyBottom: '#8a918f',
    sunElevation: 18, sunColor: '#f3efe6', sunIntensity: 1.1, sunSize: 3.0,
    hemiSky: '#dfe5ea', hemiGround: '#59614f', hemiIntensity: 1.5,
    fog: { type: 'exp2', color: '#c4c9cd', density: 0.0072 },
    grass: '#4a6838', mountains: '#9aa4ad', envIntensity: 0.8, exposure: 1.05,
    trees: ['#2d4a30', '#36553a', '#2a4430'], stars: 0, lamps: true, headlights: true,
  },
  night: {
    name: 'Nachtrennen', icon: '🌙',
    skyTop: '#02040d', skyHorizon: '#0d1838', skyBottom: '#05070c',
    sunElevation: 38, sunColor: '#9fb6ff', sunIntensity: 0.45, sunSize: 0.6,
    hemiSky: '#4a5f9c', hemiGround: '#151a16', hemiIntensity: 0.9,
    fog: { type: 'linear', color: '#0b1430', near: 90, far: 800 },
    grass: '#24361e', mountains: '#0d1428', envIntensity: 0.55, exposure: 1.15,
    trees: ['#1b3320', '#203a22', '#183020'], stars: 1, lamps: true, headlights: true,
  },
};

export function pickTheme(rng) {
  const keys = ['day', 'day', 'autumn', 'sunset', 'fog', 'night'];
  const key = rng.pick(keys);
  return { key, ...THEMES[key], sunAzimuth: rng.float(0, Math.PI * 2) };
}

function sunDirection(theme) {
  const el = THREE.MathUtils.degToRad(theme.sunElevation);
  return new THREE.Vector3(Math.cos(el) * Math.cos(theme.sunAzimuth), Math.sin(el),
    Math.cos(el) * Math.sin(theme.sunAzimuth)).normalize();
}

function skyMaterial(theme) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color(theme.skyTop) },
      horizon: { value: new THREE.Color(theme.skyHorizon) },
      bottom: { value: new THREE.Color(theme.skyBottom) },
      sunDir: { value: sunDirection(theme) },
      sunColor: { value: new THREE.Color(theme.sunColor) },
      sunSize: { value: theme.sunSize },
      stars: { value: theme.stars },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww; // immer auf der Fernebene
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 top, horizon, bottom, sunDir, sunColor;
      uniform float sunSize, stars;
      varying vec3 vDir;
      float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453); }
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = h > 0.0 ? mix(horizon, top, pow(clamp(h, 0.0, 1.0), 0.55))
                           : mix(horizon, bottom, pow(clamp(-h * 4.0, 0.0, 1.0), 0.6));
        float sd = max(dot(d, sunDir), 0.0);
        col += sunColor * pow(sd, 12.0) * 0.28 * sunSize;          // Halo
        col += sunColor * pow(sd, 180.0 / sunSize) * 0.6;          // Korona
        col += sunColor * smoothstep(0.9993 - 0.0004 * sunSize, 0.9997, sd) * 4.0; // Scheibe
        if (stars > 0.0 && h > 0.02) {
          vec3 cell = floor(d * 380.0);
          float s = hash(cell);
          float tw = step(0.9965, s) * (0.5 + 0.5 * hash(cell + 1.7));
          col += vec3(tw) * stars * smoothstep(0.02, 0.25, h);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export class Environment {
  /**
   * world: Gelände/Fluss/Strecke (world.js). quality: { shadowMapSize, terrainStep } – mobil gröber.
   * Bäume und Felsen sind auf allen Geräten gleich (sie sind Hindernisse => Fairness).
   */
  constructor(renderer, scene, world, theme, rng, quality = {}) {
    this.quality = { shadowMapSize: 2048, terrainStep: 6, ...quality };
    this.scene = scene;
    this.world = world;
    this.theme = theme;
    this.group = new THREE.Group();
    scene.add(this.group);

    renderer.toneMappingExposure = theme.exposure;
    const fogColor = new THREE.Color(theme.fog.color);
    scene.fog = theme.fog.type === 'exp2'
      ? new THREE.FogExp2(fogColor, theme.fog.density)
      : new THREE.Fog(fogColor, theme.fog.near, theme.fog.far);
    scene.background = fogColor;

    // Himmel
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), skyMaterial(theme));
    this.sky.scale.setScalar(3000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    this.group.add(this.sky);

    // Reflexionen: Umgebungstextur aus dem Himmel vorfiltern (PMREM).
    const envScene = new THREE.Scene();
    const envSky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), this.sky.material);
    envScene.add(envSky);
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = pmrem.fromScene(envScene, 0.02, 0.1, 200);
    pmrem.dispose();
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = theme.envIntensity;

    // Licht
    this.hemi = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, theme.hemiIntensity);
    this.group.add(this.hemi);
    this.sunDir = sunDirection(theme);
    this.sun = new THREE.DirectionalLight(theme.sunColor, theme.sunIntensity);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(this.quality.shadowMapSize, this.quality.shadowMapSize);
    const sc = this.sun.shadow.camera;
    sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 1; sc.far = 500;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.group.add(this.sun, this.sun.target);

    const aniso = renderer.capabilities.getMaxAnisotropy();
    this.palette = makePalette(theme);
    this.buildTerrain(world, aniso);
    this.buildWater(world, theme);
    this.buildMountains(theme, rng.fork('mountains'));
    this.buildTrees(world, theme, rng.fork('trees'));
    this.buildRocks(world, rng.fork('rocks'));
  }

  /** Höhe für das Gelände-Mesh; außerhalb der Karte steigt das Land sanft zu Hügeln an. */
  terrainHeight(x, z) {
    const half = WORLD_SIZE / 2;
    const out = Math.max(0, Math.abs(x) - half, Math.abs(z) - half);
    let h = this.world.groundHeight(x, z);
    if (out > 0) h += out * 0.11 + Math.sin(x / 170) * Math.cos(z / 210) * Math.min(1, out / 150) * 14;
    return h;
  }

  buildTerrain(world, aniso) {
    const half = WORLD_SIZE / 2;
    const step = this.quality.terrainStep;
    const inner = [];
    for (let v = -half; v <= half + 1e-6; v += step) inner.push(v);
    const outer = [2100, 1650, 1350, 1150, 1020, 950];
    const axis = [...outer.map((v) => -v), ...inner, ...outer.slice().reverse()];
    const n = axis.length;
    const pos = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
    const P = this.palette, c = new THREE.Color();
    let k = 0;
    for (let j = 0; j < n; j++) {
      const z = axis[j];
      for (let i = 0; i < n; i++, k++) {
        const x = axis[i];
        let h = this.terrainHeight(x, z);
        pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
        uv[k * 2] = x / 14; uv[k * 2 + 1] = z / 14;
        // Farbe: Gras, Fels an steilen Hängen, Sand am Ufer, Schlamm im Flussbett
        const [gx, gz] = world.gradient(x, z, 3);
        const slope = Math.hypot(gx, gz);
        const tone = 0.5 + 0.5 * Math.sin(x * 0.011 + Math.cos(z * 0.009) * 2.3) * Math.cos(z * 0.013 - x * 0.004);
        c.copy(P.grass).lerp(P.grassDry, tone * 0.55);
        c.lerp(P.rock, smoothstep(0.42, 0.75, slope));
        const rd = world.riverDist.sample(x, z) - world.riverHalfW.sample(x, z);
        if (rd < 7 && h < 2.2) c.lerp(P.sand, smoothstep(7, 2, rd) * smoothstep(2.2, 1.0, h));
        if (h < -0.15) c.copy(P.mud);
        if (Math.abs(x) > half || Math.abs(z) > half) c.lerp(P.grassDry, 0.3);
        col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
      }
    }
    const idx = new Uint32Array((n - 1) * (n - 1) * 6);
    let t = 0;
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i, b = a + 1, d = a + n, e = d + 1;
        idx[t++] = a; idx[t++] = d; idx[t++] = b;
        idx[t++] = b; idx[t++] = d; idx[t++] = e;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    const tex = grassTexture('#d4d4d4', aniso);
    const mat = new THREE.MeshStandardMaterial({
      map: tex, vertexColors: true, roughness: 0.95, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  /** Fluss als Band entlang der Flusslinie; die Normal-Map wandert mit der Strömung. */
  buildWater(world, theme) {
    const RS = world.river.samples;
    const pos = [], uv = [];
    for (const p of RS) {
      const w = p.halfW + 14;
      pos.push(p.x + p.nx * w, WATER_LEVEL, p.z + p.nz * w, p.x - p.nx * w, WATER_LEVEL, p.z - p.nz * w);
      uv.push(0, p.s / 18, w * 2 / 18, p.s / 18);
    }
    const idx = [];
    for (let i = 0; i < RS.length - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    if (geo.attributes.normal.getY(0) < 0) { geo.index.array.reverse(); geo.computeVertexNormals(); }
    this.waterNormal = waterNormalTexture();
    const night = theme.key === 'night';
    this.water = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: new THREE.Color(night ? '#0c1a26' : '#1d4f63').lerp(new THREE.Color(theme.skyHorizon), night ? 0.1 : 0.22),
      roughness: 0.06, metalness: 0.2, normalMap: this.waterNormal, normalScale: new THREE.Vector2(0.35, 0.35),
      transparent: true, opacity: 0.86, envMapIntensity: 1.2,
    }));
    this.water.receiveShadow = true;
    this.water.renderOrder = 1;
    this.group.add(this.water);
  }

  buildMountains(theme, rng) {
    const count = 40;
    const geo = new THREE.ConeGeometry(1, 1, 7, 1);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ color: theme.mountains, roughness: 1, flatShading: true });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rng.float(-0.06, 0.06);
      const r = 1750 + rng.float(0, 450);
      p.set(Math.cos(a) * r, 40, Math.sin(a) * r);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng.float(0, Math.PI));
      const h = rng.float(160, 380);
      s.set(rng.float(260, 480), h, rng.float(260, 480));
      mesh.setMatrixAt(i, m.compose(p, q, s));
      mesh.setColorAt(i, new THREE.Color(theme.mountains).offsetHSL(0, 0, rng.float(-0.04, 0.04)));
    }
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  /** Bäume und Felsen: Positionen und Größen kommen aus world.js (dort sind sie auch Hindernisse). */
  buildTrees(world, theme, rng) {
    const trees = world.trees;
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 1, 6);
    trunkGeo.translate(0, 0.5, 0);
    const pineGeo = new THREE.ConeGeometry(1, 1, 8, 1);
    pineGeo.translate(0, 0.5, 0);
    const leafGeo = new THREE.IcosahedronGeometry(1, 1);
    const trunkMat = new THREE.MeshStandardMaterial({ map: barkTexture(), roughness: 1 });
    const crownMat = new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true });
    const pineCount = trees.filter((t) => t.pine).length;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, trees.length));
    const pineMesh = new THREE.InstancedMesh(pineGeo, crownMat, Math.max(1, pineCount));
    const leafMesh = new THREE.InstancedMesh(leafGeo, crownMat, Math.max(1, trees.length - pineCount));
    trunks.count = trees.length;
    pineMesh.count = pineCount;
    leafMesh.count = trees.length - pineCount;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();
    let pi = 0, li = 0;
    trees.forEach((t, n) => {
      const { x, z, y, scale, trunkH } = t;
      q.setFromAxisAngle(up, rng.float(0, Math.PI * 2));
      trunks.setMatrixAt(n, m.compose(p.set(x, y, z), q, s.set(scale, trunkH, scale)));
      color.set(rng.pick(theme.trees)).offsetHSL(rng.float(-0.02, 0.02), 0, rng.float(-0.05, 0.05));
      if (t.pine) {
        pineMesh.setMatrixAt(pi, m.compose(p.set(x, y + trunkH * 0.7, z), q, s.set(2.6 * scale, 8.5 * scale, 2.6 * scale)));
        pineMesh.setColorAt(pi++, color);
      } else {
        leafMesh.setMatrixAt(li, m.compose(p.set(x, y + trunkH + 1.7 * scale, z), q, s.set(3.1 * scale, 2.8 * scale, 3.1 * scale)));
        leafMesh.setColorAt(li++, color);
      }
    });
    for (const mesh of [trunks, pineMesh, leafMesh]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
  }

  buildRocks(world, rng) {
    const rocks = world.rocks;
    const geo = new THREE.IcosahedronGeometry(1, 0);
    const mat = new THREE.MeshStandardMaterial({ color: this.palette.rock.clone().multiplyScalar(1.1), roughness: 0.95, flatShading: true });
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, rocks.length));
    mesh.count = rocks.length;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    rocks.forEach(({ x, z, y, scale: sc }, i) => {
      q.setFromEuler(new THREE.Euler(rng.float(0, 3), rng.float(0, 3), rng.float(0, 3)));
      s.set(sc * rng.float(0.9, 1.5), sc * rng.float(0.6, 1.0), sc * rng.float(0.9, 1.4));
      mesh.setMatrixAt(i, m.compose(p.set(x, y, z), q, s));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    this.group.add(mesh);
  }

  /** Schatten-Box und Himmel wandern mit dem Auto/der Kamera. */
  update(focus, camera, dt = 0) {
    this.sky.position.copy(camera.position);
    if (this.waterNormal) this.waterNormal.offset.y -= dt * 0.05;
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 220);
    this.sun.target.updateMatrixWorld();
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        for (const mat of [].concat(o.material)) {
          for (const k of ['map', 'roughnessMap', 'normalMap']) if (mat[k]) mat[k].dispose();
          mat.dispose();
        }
      }
    });
    this.envRT.dispose();
    this.scene.environment = null;
  }
}
