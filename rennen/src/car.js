// Prozedurales Sportwagen-Modell (zeigt in +z). Nur Darstellung – Physik steckt in physics.js.
import * as THREE from 'three';
import { carbonTexture, tireTexture } from './textures.js';

export const CAR_COLORS = [
  { name: 'Rennrot', hex: '#c8102e' },
  { name: 'Racing-Gelb', hex: '#f5b301' },
  { name: 'Petrol', hex: '#0f7c8c' },
  { name: 'Mitternacht', hex: '#1c2a5a' },
  { name: 'Perlweiß', hex: '#e8e8ea' },
  { name: 'Giftgrün', hex: '#3fae2a' },
];

const WHEEL_R = 0.36;
const WHEEL_W = 0.3;

function profileShape(points) {
  const s = new THREE.Shape();
  s.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.length === 4) s.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    else s.lineTo(p[0], p[1]);
  }
  s.closePath();
  return s;
}

/** Extrudiert ein Seitenprofil (z/y) über die Breite (x) und zentriert es. */
function extrudeSide(shape, width, bevel) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: 5, curveSegments: 18, steps: 1,
  });
  g.rotateY(-Math.PI / 2);
  g.translate((width - bevel * 2) / 2, 0, 0);
  g.computeVertexNormals();
  return g;
}

export class CarModel {
  constructor(colorHex) {
    this.root = new THREE.Group();     // Position + Gierwinkel
    this.body = new THREE.Group();     // Nicken/Wanken
    this.root.add(this.body);

    this.paint = new THREE.MeshPhysicalMaterial({
      color: colorHex, metalness: 0.6, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05,
    });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x0b0f16, metalness: 0.3, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02,
      envMapIntensity: 1.6,
    });
    const carbon = new THREE.MeshStandardMaterial({ map: carbonTexture(), metalness: 0.4, roughness: 0.35 });
    const black = new THREE.MeshStandardMaterial({ color: 0x0c0c0e, roughness: 0.6 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 1, roughness: 0.15 });

    // Karosserie (Seitenprofil: z nach vorne, y nach oben)
    const bodyShape = profileShape([
      [-2.18, 0.3], [-2.26, 0.58], [-2.24, 0.86, -2.05, 0.97], [-1.35, 1.0], [0.55, 0.96],
      [1.55, 0.86, 2.12, 0.68], [2.3, 0.52, 2.26, 0.36], [2.12, 0.28],
      // Radhausausschnitte als flache Bögen
      [1.82, 0.28], [1.72, 0.62, 1.38, 0.66], [1.04, 0.62, 0.94, 0.28],
      [-0.94, 0.28], [-1.04, 0.62, -1.38, 0.66], [-1.72, 0.62, -1.82, 0.28],
    ]);
    const bodyMesh = new THREE.Mesh(extrudeSide(bodyShape, 1.86, 0.1), this.paint);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    this.body.add(bodyMesh);

    // Kabine (Glas) + Dach in Wagenfarbe
    const cabinShape = profileShape([
      [-1.5, 0.96], [-1.05, 1.28, -0.55, 1.36], [0.05, 1.37], [0.45, 1.3, 0.95, 0.95],
    ]);
    const cabin = new THREE.Mesh(extrudeSide(cabinShape, 1.46, 0.08), glass);
    cabin.castShadow = true;
    this.body.add(cabin);
    const roofShape = profileShape([[-0.95, 1.33], [-0.6, 1.39, 0.0, 1.4], [0.3, 1.37], [0.0, 1.35], [-0.6, 1.36]]);
    const roof = new THREE.Mesh(extrudeSide(roofShape, 1.3, 0.04), this.paint);
    roof.castShadow = true;
    this.body.add(roof);

    // Front-Splitter, Seitenschweller, Diffusor, Heckflügel
    const box = (w, h, d, mat, x, y, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      this.body.add(m);
      return m;
    };
    box(1.9, 0.05, 0.4, carbon, 0, 0.27, 2.1);
    box(0.08, 0.1, 1.75, carbon, 0.95, 0.33, 0);
    box(0.08, 0.1, 1.75, carbon, -0.95, 0.33, 0);
    box(1.6, 0.12, 0.3, carbon, 0, 0.32, -2.1);
    box(1.76, 0.05, 0.42, carbon, 0, 1.24, -1.98);          // Flügel
    box(0.06, 0.34, 0.5, carbon, 0.88, 1.17, -1.98);         // Endplatten
    box(0.06, 0.34, 0.5, carbon, -0.88, 1.17, -1.98);
    box(0.06, 0.3, 0.12, carbon, 0.5, 1.07, -1.98);          // Stützen
    box(0.06, 0.3, 0.12, carbon, -0.5, 1.07, -1.98);
    // Spiegel
    box(0.2, 0.1, 0.16, this.paint, 0.86, 1.05, 0.55);
    box(0.2, 0.1, 0.16, this.paint, -0.86, 1.05, 0.55);
    // Kühlergrill
    box(1.0, 0.16, 0.05, black, 0, 0.42, 2.24);

    // Scheinwerfer & Rückleuchten
    this.headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf4f7ff, emissiveIntensity: 1.2, roughness: 0.1 });
    this.tailMat = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1010, emissiveIntensity: 0.8, roughness: 0.3 });
    for (const sx of [-1, 1]) {
      const hl = box(0.46, 0.08, 0.2, this.headMat, sx * 0.62, 0.68, 2.08);
      hl.rotation.x = -0.35;
      box(0.5, 0.07, 0.05, this.tailMat, sx * 0.55, 0.84, -2.255);
      const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.2, 12), chrome);
      ex.rotation.x = Math.PI / 2;
      ex.position.set(sx * 0.28, 0.33, -2.24);
      this.body.add(ex);
    }
    box(0.6, 0.04, 0.05, this.tailMat, 0, 0.84, -2.255);

    // Räder: pivot (lenkt) -> spin (dreht)
    const tireGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, WHEEL_W, 28, 1);
    tireGeo.rotateZ(Math.PI / 2);
    const tireMat = new THREE.MeshStandardMaterial({ map: tireTexture(), color: 0x333333, roughness: 0.92 });
    const rimGeo = new THREE.CylinderGeometry(WHEEL_R * 0.66, WHEEL_R * 0.66, WHEEL_W + 0.02, 20);
    rimGeo.rotateZ(Math.PI / 2);
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x2b2d31, metalness: 0.9, roughness: 0.25 });
    const spokeGeo = new THREE.BoxGeometry(0.04, WHEEL_R * 1.25, 0.07);
    this.wheels = [];
    const positions = [[0.86, 1.38, true], [-0.86, 1.38, true], [0.86, -1.38, false], [-0.86, -1.38, false]];
    for (const [x, z, front] of positions) {
      const pivot = new THREE.Group();
      pivot.position.set(x, WHEEL_R, z);
      const spin = new THREE.Group();
      pivot.add(spin);
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      spin.add(tire);
      spin.add(new THREE.Mesh(rimGeo, rimMat));
      for (let k = 0; k < 5; k++) {
        const sp = new THREE.Mesh(spokeGeo, chrome);
        sp.position.x = Math.sign(x) * (WHEEL_W / 2 + 0.012);
        sp.rotation.x = (k / 5) * Math.PI;
        spin.add(sp);
      }
      this.root.add(pivot); // Räder nicht mitwanken lassen
      this.wheels.push({ pivot, spin, front, x, z });
    }

    // Unterboden-Schatten (weich, auch ohne Schattenwurf sichtbar)
    const shadowTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const ctx = c.getContext('2d');
      const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 64);
      g.addColorStop(0, 'rgba(0,0,0,0.6)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(c);
    })();
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 5.2),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -10 }));
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.05;
    blob.renderOrder = 1;
    this.root.add(blob);
    this.blob = blob;

    // Scheinwerfer-Lichtkegel (nur bei Dunkelheit aktiv)
    this.headlights = [];
    for (const sx of [-0.62, 0.62]) {
      const spot = new THREE.SpotLight(0xf2f5ff, 0, 110, 0.42, 0.55, 1.3);
      spot.position.set(sx, 0.7, 2.1);
      spot.target.position.set(sx * 1.6, 0, 22);
      this.root.add(spot, spot.target);
      this.headlights.push(spot);
    }
  }

  setColor(hex) { this.paint.color.set(hex); }

  setHeadlights(on, intensity = 90) {
    for (const s of this.headlights) { s.intensity = on ? intensity : 0; s.visible = on; }
    this.headMat.emissiveIntensity = on ? 6 : 1.2;
  }

  /** Überträgt den Physikzustand auf das Modell. */
  sync(state, dt) {
    this.root.position.set(state.x, state.y ?? 0, state.z);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(-(state.pitch || 0), state.heading, state.roll || 0);
    this.blob.visible = !state.airborne;
    // Nicken bei Beschleunigung, Wanken in Kurven (weich gefiltert)
    const k = 1 - Math.exp(-dt * 8);
    this.body.rotation.x += (THREE.MathUtils.clamp(-state.accelLong * 0.0045, -0.05, 0.05) - this.body.rotation.x) * k;
    this.body.rotation.z += (THREE.MathUtils.clamp(state.accelLat * 0.0028, -0.055, 0.055) - this.body.rotation.z) * k;
    this.body.position.y = state.bump;
    for (const w of this.wheels) {
      w.spin.rotation.x += (state.forwardSpeed / WHEEL_R) * dt;
      if (w.front) w.pivot.rotation.y = state.steer;
    }
    this.tailMat.emissiveIntensity = state.braking ? 5 : (this.headlights[0].visible ? 3.5 : 0.8);
  }

  /** Weltpositionen der Hinterräder (für Reifenspuren & Rauch). */
  rearWheelWorld(out1, out2) {
    this.root.updateMatrixWorld();
    out1.set(0.86, 0, -1.38).applyMatrix4(this.root.matrixWorld);
    out2.set(-0.86, 0, -1.38).applyMatrix4(this.root.matrixWorld);
  }
}
