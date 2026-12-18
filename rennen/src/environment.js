// Lichtstimmung, Himmel, Boden, Berge und Bäume – alles prozedural.
import * as THREE from 'three';
import { BARRIER_OFFSET } from './track.js';
import { grassTexture, barkTexture } from './textures.js';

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
  /** quality: { shadowMapSize, treeFactor } – auf Mobilgeräten reduziert. */
  constructor(renderer, scene, track, theme, rng, quality = {}) {
    this.quality = { shadowMapSize: 2048, treeFactor: 1, ...quality };
    this.scene = scene;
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
    this.sky.scale.setScalar(2000);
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

    this.buildGround(track, theme, renderer);
    this.buildMountains(track, theme, rng.fork('mountains'));
    this.buildTrees(track, theme, rng.fork('trees'));
  }

  buildGround(track, theme, renderer) {
    const size = 4000; // fein unterteilt: riesige Dreiecke erzeugen Tiefenfehler (Gras flimmert durch die Straße)
    const tex = grassTexture(theme.grass, renderer.capabilities.getMaxAnisotropy());
    tex.repeat.set(size / 14, size / 14);
    const mat = new THREE.MeshStandardMaterial({
      map: tex, roughness: 0.95, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4,
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size, 100, 100), mat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(track.bounds.cx, 0, track.bounds.cz);
    ground.receiveShadow = true;
    this.group.add(ground);
  }

  buildMountains(track, theme, rng) {
    const count = 34;
    const geo = new THREE.ConeGeometry(1, 1, 7, 1);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ color: theme.mountains, roughness: 1, flatShading: true });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const base = track.bounds.radius + 520;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rng.float(-0.08, 0.08);
      const r = base + rng.float(0, 380);
      p.set(track.bounds.cx + Math.cos(a) * r, -4, track.bounds.cz + Math.sin(a) * r);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng.float(0, Math.PI));
      const h = rng.float(90, 260);
      s.set(rng.float(160, 320), h, rng.float(160, 320));
      mesh.setMatrixAt(i, m.compose(p, q, s));
      mesh.setColorAt(i, new THREE.Color(theme.mountains).offsetHSL(0, 0, rng.float(-0.04, 0.04)));
    }
    this.group.add(mesh);
  }

  buildTrees(track, theme, rng) {
    const minDist = BARRIER_OFFSET + 6;
    const coarse = track.samples.filter((_, i) => i % 3 === 0);
    const clearOf = (x, z, d) => {
      const d2 = d * d;
      for (const p of coarse) if ((p.x - x) ** 2 + (p.z - z) ** 2 < d2) return false;
      return true;
    };
    const spots = [];
    // Dicht an der Strecke (sichtbar beim Fahren)
    for (let tries = 0; spots.length < 420 * this.quality.treeFactor && tries < 3000; tries++) {
      const smp = track.sample(rng.int(0, track.count - 1));
      const side = rng.chance(0.5) ? 1 : -1;
      const off = side * rng.float(minDist + 2, 140);
      const x = smp.x + smp.nx * off + rng.float(-6, 6);
      const z = smp.z + smp.nz * off + rng.float(-6, 6);
      if (clearOf(x, z, minDist)) spots.push([x, z]);
    }
    // Verstreut in der Umgebung
    const R = track.bounds.radius + 380;
    for (let tries = 0; spots.length < 760 * this.quality.treeFactor && tries < 3000; tries++) {
      const a = rng.float(0, Math.PI * 2), r = Math.sqrt(rng.next()) * R;
      const x = track.bounds.cx + Math.cos(a) * r, z = track.bounds.cz + Math.sin(a) * r;
      if (clearOf(x, z, minDist + 10)) spots.push([x, z]);
    }

    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 1, 6);
    trunkGeo.translate(0, 0.5, 0);
    const pineGeo = new THREE.ConeGeometry(1, 1, 8, 1);
    pineGeo.translate(0, 0.5, 0);
    const leafGeo = new THREE.IcosahedronGeometry(1, 1);
    const trunkMat = new THREE.MeshStandardMaterial({ map: barkTexture(), roughness: 1 });
    const crownMat = new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true });

    const pines = spots.filter(() => rng.chance(0.55));
    const leafy = spots.filter((s) => !pines.includes(s));
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
    const pineMesh = new THREE.InstancedMesh(pineGeo, crownMat, Math.max(1, pines.length));
    const leafMesh = new THREE.InstancedMesh(leafGeo, crownMat, Math.max(1, leafy.length));
    pineMesh.count = pines.length;
    leafMesh.count = leafy.length;

    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();
    let ti = 0, pi = 0, li = 0;
    for (const spot of spots) {
      const isPine = pines.includes(spot);
      const scale = rng.float(0.75, 1.45);
      const trunkH = (isPine ? 2.2 : 3.2) * scale;
      q.setFromAxisAngle(up, rng.float(0, Math.PI * 2));
      p.set(spot[0], 0, spot[1]);
      s.set(scale, trunkH, scale);
      trunks.setMatrixAt(ti++, m.compose(p, q, s));
      color.set(rng.pick(theme.trees)).offsetHSL(rng.float(-0.02, 0.02), 0, rng.float(-0.05, 0.05));
      if (isPine) {
        p.set(spot[0], trunkH * 0.7, spot[1]);
        s.set(2.6 * scale, 8.5 * scale, 2.6 * scale);
        pineMesh.setMatrixAt(pi, m.compose(p, q, s));
        pineMesh.setColorAt(pi++, color);
      } else {
        p.set(spot[0], trunkH + 1.7 * scale, spot[1]);
        s.set(3.1 * scale, 2.8 * scale, 3.1 * scale);
        leafMesh.setMatrixAt(li, m.compose(p, q, s));
        leafMesh.setColorAt(li++, color);
      }
    }
    for (const mesh of [trunks, pineMesh, leafMesh]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
  }

  /** Schatten-Box und Himmel wandern mit dem Auto/der Kamera. */
  update(focus, camera) {
    this.sky.position.copy(camera.position);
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
          for (const k of ['map', 'roughnessMap']) if (mat[k]) mat[k].dispose();
          mat.dispose();
        }
      }
    });
    this.envRT.dispose();
    this.scene.environment = null;
  }
}
