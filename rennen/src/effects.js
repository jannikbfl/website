// Reifenspuren (Ringpuffer aus Vierecken) und Reifenrauch (GPU-Partikel).
import * as THREE from 'three';
import { radialTexture } from './textures.js';

export class SkidMarks {
  constructor(scene, maxSegments = 3000) {
    this.max = maxSegments;
    this.pos = new Float32Array(maxSegments * 4 * 3);
    this.alpha = new Float32Array(maxSegments * 4);
    const idx = new Uint32Array(maxSegments * 6);
    for (let i = 0; i < maxSegments; i++) idx.set([i * 4, i * 4 + 2, i * 4 + 1, i * 4 + 1, i * 4 + 2, i * 4 + 3], i * 6);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true,
      polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
      vertexShader: /* glsl */`
        attribute float alpha; varying float vA;
        #include <fog_pars_vertex>
        void main() { vA = alpha; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`
        varying float vA;
        #include <fog_pars_fragment>
        void main() { gl_FragColor = vec4(0.03, 0.03, 0.035, vA * 0.55);
          #include <fog_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.cursor = 0;
    this.last = [null, null];
  }

  /** wheel: 0/1, p: Weltposition, strength 0..1 (0 = Spur unterbrechen). */
  add(wheel, p, strength, dirX, dirZ) {
    if (strength <= 0.05) { this.last[wheel] = null; return; }
    const prev = this.last[wheel];
    const half = 0.15;
    const sx = dirZ * half, sz = -dirX * half;
    const cur = { l: [p.x + sx, p.z + sz], r: [p.x - sx, p.z - sz] };
    if (prev && (p.x - prev.x) ** 2 + (p.z - prev.z) ** 2 > 0.04) {
      const i = this.cursor;
      const y = p.y + 0.055, py = prev.y;
      this.pos.set([prev.l[0], py, prev.l[1], prev.r[0], py, prev.r[1], cur.l[0], y, cur.l[1], cur.r[0], y, cur.r[1]], i * 12);
      this.alpha.set([prev.a, prev.a, strength, strength], i * 4);
      this.cursor = (i + 1) % this.max;
      this.geo.attributes.position.needsUpdate = true;
      this.geo.attributes.alpha.needsUpdate = true;
      Object.assign(cur, { x: p.x, z: p.z, y: p.y + 0.055, a: Math.min(1, strength) });
      this.last[wheel] = cur;
    } else if (!prev) {
      this.last[wheel] = Object.assign(cur, { x: p.x, z: p.z, y: p.y + 0.055, a: Math.min(1, strength) });
    }
  }

  clear() {
    this.pos.fill(0);
    this.alpha.fill(0);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.alpha.needsUpdate = true;
    this.last = [null, null];
  }
}

export class Smoke {
  constructor(scene, color = 0xdddddd, max = 260) {
    this.max = max;
    this.p = new Float32Array(max * 3);
    this.v = new Float32Array(max * 3);
    this.life = new Float32Array(max);   // verbleibend
    this.total = new Float32Array(max);
    this.size = new Float32Array(max);
    this.alphaA = new Float32Array(max);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('alpha', new THREE.BufferAttribute(this.alphaA, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { map: { value: radialTexture() }, color: { value: new THREE.Color(color) }, scale: { value: 600 } },
      vertexShader: /* glsl */`
        attribute float size; attribute float alpha; varying float vA; uniform float scale;
        void main() { vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * scale / max(-mv.z, 0.1); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */`
        uniform sampler2D map; uniform vec3 color; varying float vA;
        void main() { vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(color, t.a * vA);
          if (gl_FragColor.a < 0.01) discard;
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(this.geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);
    this.cursor = 0;
  }

  setViewportHeight(h, fov) {
    this.material.uniforms.scale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
  }

  emit(pos, vx, vz, amount) {
    const i = this.cursor;
    this.cursor = (i + 1) % this.max;
    this.p.set([pos.x + (Math.random() - 0.5) * 0.3, pos.y + 0.25, pos.z + (Math.random() - 0.5) * 0.3], i * 3);
    this.v.set([vx * 0.25 + (Math.random() - 0.5) * 1.5, 0.8 + Math.random() * 1.2, vz * 0.25 + (Math.random() - 0.5) * 1.5], i * 3);
    const life = 1.1 + Math.random() * 1.1;
    this.life[i] = life;
    this.total[i] = life;
    this.size[i] = 0.6;
    this.alphaA[i] = 0.35 * amount;
  }

  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { this.alphaA[i] = 0; continue; }
      this.life[i] -= dt;
      const t = 1 - this.life[i] / this.total[i];
      const k = Math.exp(-dt * 1.6);
      this.v[i * 3] *= k; this.v[i * 3 + 2] *= k;
      this.p[i * 3] += this.v[i * 3] * dt;
      this.p[i * 3 + 1] += this.v[i * 3 + 1] * dt;
      this.p[i * 3 + 2] += this.v[i * 3 + 2] * dt;
      this.size[i] = 0.8 + t * 4.5;
      this.alphaA[i] = Math.max(0, this.alphaA[i] - dt * 0.18) * (this.life[i] > 0 ? 1 : 0);
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.size.needsUpdate = true;
    this.geo.attributes.alpha.needsUpdate = true;
  }

  clear() { this.life.fill(0); this.alphaA.fill(0); }
}
