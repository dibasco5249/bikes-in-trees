import * as THREE from 'three';
import { Batch, patch, mat, PAL } from './look.js';
import { rng, inside } from './geo.js';
import { heightAt } from './ground.js';

const PERSONAL = ['#2c3e66', '#8a1f22', '#1f1f22', '#d8d4cc', '#3c6b3a', '#6a4c8a', '#b6762e', '#5a6b78'];

// One bike, ~1.75 m long, wheels on x axis (front at +x). Frame white (tinted per instance), tyres dark.
export function bikeGeometry() {
  const B = new Batch(), W = '#ffffff', T = '#1b1b1d', S = '#2a2a2c';
  const wheel = new THREE.TorusGeometry(0.34, 0.035, 6, 18);
  for (const x of [-0.55, 0.55]) { B.add(wheel, T, mat(x, 0.36, 0)); B.add(new THREE.CylinderGeometry(0.03, 0.03, 0.1, 6), S, mat(x, 0.36, 0, 0, 1, 1, 1, Math.PI / 2)); }
  const tube = (x1, y1, x2, y2, r = 0.028, c = W) => {
    const L = Math.hypot(x2 - x1, y2 - y1), a = Math.atan2(y2 - y1, x2 - x1);
    B.add(new THREE.CylinderGeometry(r, r, L, 6), c, mat((x1 + x2) / 2, (y1 + y2) / 2, 0, 0, 1, 1, 1, 0, a - Math.PI / 2));
  };
  tube(-0.55, 0.36, -0.05, 0.38); tube(-0.05, 0.38, 0.4, 0.78); tube(-0.18, 0.86, -0.05, 0.38); tube(-0.55, 0.36, -0.18, 0.86, 0.022);
  tube(0.55, 0.36, 0.4, 0.78); tube(0.4, 0.78, 0.36, 1.0, 0.03, S);
  B.add(new THREE.BoxGeometry(0.06, 0.04, 0.56), S, mat(0.36, 1.0, 0));            // handlebar
  B.add(new THREE.BoxGeometry(0.26, 0.07, 0.13), S, mat(-0.2, 0.9, 0));            // saddle
  B.add(new THREE.BoxGeometry(0.3, 0.22, 0.34), W, mat(0.62, 0.86, 0));            // front basket
  B.add(new THREE.BoxGeometry(0.4, 0.03, 0.14), W, mat(-0.55, 0.72, 0));           // rear rack/fender
  B.add(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 10), S, mat(-0.05, 0.38, 0, 0, 1, 1, 1, Math.PI / 2)); // crank
  return B.build();
}

export function buildBikes(world, grid, trees, scene) {
  const R = rng(5), geo = bikeGeometry();
  const material = patch(new THREE.MeshLambertMaterial({ vertexColors: true }), { snowAmt: 0.8 });
  const racks = world.racks.slice(0, 160);
  const bikes = [], rails = [];
  const tmp = [];
  for (const [rx, rz] of racks) {
    // orient along the nearest wall or path: just use a stable random angle snapped to 90 deg of the nearest building edge
    let ang = R() * Math.PI, best = 30;
    for (const s of grid.near(rx, rz, tmp)) { const [x1, z1, x2, z2] = s; const d = Math.hypot((x1 + x2) / 2 - rx, (z1 + z2) / 2 - rz); if (d < best) { best = d; ang = Math.atan2(z2 - z1, x2 - x1); } }
    let ok = true; for (const s of grid.near(rx, rz, tmp)) if (inside(rx, rz, s[4].ring)) ok = false;
    if (!ok) continue;
    const n = 3 + (R() * 4 | 0), y = heightAt(world, rx, rz);
    rails.push({ x: rx, z: rz, ang, n });
    for (let i = 0; i < n; i++) {
      if (R() < 0.18) continue; // empty slot
      const t = (i - (n - 1) / 2) * 0.95, x = rx + Math.cos(ang) * t, z = rz + Math.sin(ang) * t;
      const share = R() < 0.4;
      bikes.push({ x, z, y, ang: ang + Math.PI / 2 + (R() - 0.5) * 0.12, share, locked: share ? false : R() > 0.32,
        color: share ? PAL.bikeTeal : PERSONAL[(R() * PERSONAL.length) | 0], state: 'rack' });
    }
  }
  // Bikes already stuck up in trees, spread around campus
  const big = trees.filter(t => t.sp !== 4 && t.h > 10);
  const treeBikes = [];
  const want = Math.min(12, big.length);
  for (let k = 0; k < want; k++) {
    let best = null, bd = -1;
    for (let tries = 0; tries < 40; tries++) { const t = big[(R() * big.length) | 0]; const d = Math.min(1e9, ...treeBikes.map(b => Math.hypot(b.tree.x - t.x, b.tree.z - t.z))); if (d > bd) { bd = d; best = t; } }
    if (!best) break;
    const b = { tree: best, color: ['#e9e3d6', '#3a8fd0', '#e0b02a', '#d84a3a', '#f0f0ea'][(R() * 5) | 0], share: false, locked: false, state: 'tree', spotted: false, preset: true, tilt: (R() - 0.5) * 0.7, ang: R() * 6.28 };
    treeBikes.push(b); bikes.push(b);
  }

  const MAX = bikes.length + 40;
  const im = new THREE.InstancedMesh(geo, material, MAX); im.castShadow = true; im.receiveShadow = true;
  im.frustumCulled = false; scene.add(im);
  const lockG = new THREE.TorusGeometry(0.09, 0.018, 5, 10, Math.PI); const lockM = new THREE.MeshLambertMaterial({ color: '#e2c22c' });
  const locks = new THREE.InstancedMesh(lockG, lockM, MAX); locks.frustumCulled = false; scene.add(locks);
  const railG = new THREE.BoxGeometry(1, 0.06, 0.06); const railM = patch(new THREE.MeshLambertMaterial({ color: '#7d8186' }));
  const railIm = new THREE.InstancedMesh(railG, railM, rails.length); scene.add(railIm);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color(), hide = new THREE.Matrix4().makeScale(0, 0, 0);
  rails.forEach((r, i) => { railIm.setMatrixAt(i, m4.compose(new THREE.Vector3(r.x, heightAt(world, r.x, r.z) + 0.55, r.z), q.setFromEuler(e.set(0, -r.ang, 0)), new THREE.Vector3(r.n * 0.95 + 0.4, 1, 1))); });
  railIm.instanceMatrix.needsUpdate = true; railIm.computeBoundingSphere();

  function place(b, i) {
    if (b.state === 'rack') m4.compose(new THREE.Vector3(b.x, b.y, b.z), q.setFromEuler(e.set(0, -b.ang, 0)), new THREE.Vector3(1, 1, 1));
    else if (b.state === 'tree') {
      const t = b.tree, k = b.lift ?? 1, y = t.y + t.h * 0.5 * k + (1 - k) * 1.8;
      m4.compose(new THREE.Vector3(t.x + Math.cos(b.ang) * t.r * 0.8 * k, y, t.z + Math.sin(b.ang) * t.r * 0.8 * k), q.setFromEuler(e.set(b.tilt * k, -(b.ang + Math.PI / 2), 0.3 * k, 'YXZ')), new THREE.Vector3(1, 1, 1));
    } else if (b.state === 'carried' && b.hold) m4.copy(b.hold);
    else m4.copy(hide);
    im.setMatrixAt(i, m4);
    c.set(b.color); im.setColorAt(i, c);
    if (b.locked && b.state === 'rack') locks.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(b.x + Math.cos(b.ang) * -0.55, b.y + 0.62, b.z + Math.sin(b.ang) * -0.55), q.setFromEuler(e.set(0, -b.ang + Math.PI / 2, 0)), new THREE.Vector3(1, 1, 1)));
    else locks.setMatrixAt(i, hide);
  }
  function refresh(i) { if (i == null) bikes.forEach(place); else place(bikes[i], i); im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; locks.instanceMatrix.needsUpdate = true; }
  im.count = MAX; for (let i = bikes.length; i < MAX; i++) im.setMatrixAt(i, hide), locks.setMatrixAt(i, hide);
  refresh();
  return { bikes, treeBikes, refresh, im, geo, material, rails };
}
