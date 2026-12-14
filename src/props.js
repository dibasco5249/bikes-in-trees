import * as THREE from 'three';
import { patch, mat, U } from './look.js';
import { rng, inside } from './geo.js';
import { heightAt } from './ground.js';

// Campus-style lamp posts along footpaths (glow after dusk) and benches beside some of them.
export function buildProps(world, grid, trunks, scene, quality) {
  const R = rng(17), lamps = [], benches = [], near = [];
  const cap = { low: 350, medium: 700, high: 1100 }[quality] || 700;
  const clear = (x, z) => {
    for (const s of grid.near(x, z, near)) { if (inside(x, z, s[4].ring)) return false; const [x1, z1, x2, z2] = s, dx = x2 - x1, dz = z2 - z1, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / L2)); if (Math.hypot(x - x1 - t * dx, z - z1 - t * dz) < 1.5) return false; }
    return trunks.near(x, z, 1.6).length === 0;
  };
  for (const r of world.roads) {
    if (!['footway', 'pedestrian', 'path', 'cycleway'].includes(r.k)) continue;
    let carry = R() * 26;
    for (let i = 0; i < r.pts.length - 1 && lamps.length < cap; i++) {
      const [x1, z1] = r.pts[i], [x2, z2] = r.pts[i + 1], L = Math.hypot(x2 - x1, z2 - z1); if (L < 0.5) continue;
      const nx = -(z2 - z1) / L, nz = (x2 - x1) / L;
      for (let d = carry; d < L; d += 28) {
        const t = d / L, side = lamps.length % 2 ? 1 : -1, off = r.w / 2 + 0.7;
        const x = x1 + (x2 - x1) * t + nx * side * off, z = z1 + (z2 - z1) * t + nz * side * off;
        if (!clear(x, z)) continue;
        lamps.push([x, z]);
        if (R() < 0.3) { const bx = x + (x2 - x1) / L * 2.2, bz = z + (z2 - z1) / L * 2.2; if (clear(bx, bz)) benches.push([bx, bz, Math.atan2(z2 - z1, x2 - x1)]); }
      }
      carry = (carry - L) % 28; if (carry < 0) carry += 28;
    }
  }
  const poleG = new THREE.CylinderGeometry(0.06, 0.09, 4.2, 6); poleG.translate(0, 2.1, 0);
  const capG = new THREE.CylinderGeometry(0.28, 0.16, 0.55, 8); capG.translate(0, 4.45, 0);
  const metal = patch(new THREE.MeshLambertMaterial({ color: '#23282a' }), { snowAmt: 0.6 });
  const glow = new THREE.MeshLambertMaterial({ color: '#f3ead6', emissive: '#ffc27a', emissiveIntensity: 0 });
  const poles = new THREE.InstancedMesh(poleG, metal, lamps.length), heads = new THREE.InstancedMesh(capG, glow, lamps.length);
  const m4 = new THREE.Matrix4();
  lamps.forEach(([x, z], i) => { m4.makeTranslation(x, heightAt(world, x, z), z); poles.setMatrixAt(i, m4); heads.setMatrixAt(i, m4); });
  poles.castShadow = quality === 'high'; poles.computeBoundingSphere(); heads.computeBoundingSphere();
  // bench: slatted seat + back on two legs
  const bg = new THREE.Group(); const wood = '#6b4a2f';
  const seat = new THREE.BoxGeometry(1.8, 0.06, 0.45); seat.translate(0, 0.46, 0);
  const back = new THREE.BoxGeometry(1.8, 0.4, 0.05); back.translate(0, 0.75, -0.22);
  const legs = new THREE.BoxGeometry(1.6, 0.44, 0.06); legs.translate(0, 0.22, 0);
  const benchM = patch(new THREE.MeshLambertMaterial({ color: wood }), { snowAmt: 0.9 }), legM = metal;
  const parts = [[seat, benchM], [back, benchM], [legs, legM]].map(([g, m]) => new THREE.InstancedMesh(g, m, Math.max(1, benches.length)));
  benches.forEach(([x, z, a], i) => { m4.compose(new THREE.Vector3(x, heightAt(world, x, z), z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -a, 0)), new THREE.Vector3(1, 1, 1)); for (const p of parts) p.setMatrixAt(i, m4); });
  parts.forEach(p => { p.count = benches.length; p.computeBoundingSphere(); scene.add(p); });
  scene.add(poles, heads);
  return { lamps, benches, setNight(n) { glow.emissiveIntensity = n * 2.2; } };
}
