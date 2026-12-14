import * as THREE from 'three';
import { patch, PAL } from './look.js';
import { rng, inside } from './geo.js';
import { heightAt } from './ground.js';

// Species: canopy shape and fall palette
const SPECIES = [
  { name: 'maple', w: 0.34, cols: ['#d2462a', '#c9352a', '#e3832b', '#e05a2a'], shape: 'round', h: [9, 15] },
  { name: 'sugar', w: 0.22, cols: ['#e3832b', '#e9a03a', '#e5b53a'], shape: 'round', h: [10, 16] },
  { name: 'locust', w: 0.18, cols: ['#e5b53a', '#d9c046', '#c9a72e'], shape: 'airy', h: [8, 13] },
  { name: 'oak', w: 0.16, cols: ['#9a5a2a', '#8a6a30', '#7f8a35', '#a8692e'], shape: 'broad', h: [11, 17] },
  { name: 'spruce', w: 0.10, cols: ['#2f4a2e', '#3a5634', '#2b4030'], shape: 'cone', h: [9, 16] },
];

export function placeTrees(world, grid, quality) {
  const R = rng(21), out = [];
  const roadSegs = [];
  for (const r of world.roads) for (let i = 0; i < r.pts.length - 1; i++) roadSegs.push([...r.pts[i], ...r.pts[i + 1], r.w / 2 + 1.6]);
  // coarse road grid for distance tests
  const cell = 20, rg = new Map(), key = (i, j) => i * 100003 + j;
  for (const s of roadSegs) {
    const [x1, z1, x2, z2] = s;
    for (let i = Math.floor(Math.min(x1, x2) / cell) - 1; i <= Math.floor(Math.max(x1, x2) / cell) + 1; i++)
      for (let j = Math.floor(Math.min(z1, z2) / cell) - 1; j <= Math.floor(Math.max(z1, z2) / cell) + 1; j++) { const k = key(i, j); let a = rg.get(k); if (!a) rg.set(k, a = []); a.push(s); }
  }
  const tmp = [];
  const free = (x, z) => {
    const b = world.bounds; if (x < b.x0 + 5 || x > b.x1 - 5 || z < b.z0 + 5 || z > b.z1 - 5) return false;
    const segs = rg.get(key(Math.floor(x / cell), Math.floor(z / cell))) || [];
    for (const [x1, z1, x2, z2, w] of segs) {
      const dx = x2 - x1, dz = z2 - z1, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / L2));
      if (Math.hypot(x - x1 - t * dx, z - z1 - t * dz) < w) return false;
    }
    for (const s of grid.near(x, z, tmp)) if (inside(x, z, s[4].ring)) return false;
    for (const s of grid.near(x, z, tmp)) { // keep canopies a little off walls
      const [x1, z1, x2, z2] = s, dx = x2 - x1, dz = z2 - z1, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / L2));
      if (Math.hypot(x - x1 - t * dx, z - z1 - t * dz) < 3.5) return false;
    }
    return true;
  };
  const add = (x, z) => { if (free(x, z)) out.push({ x, z }); };
  for (const [x, z] of world.trees) add(x, z);
  const cap = { low: 900, medium: 2200, high: 3800 }[quality] || 2200;
  // along footpaths, in small clusters
  for (const r of world.roads) {
    if (!['footway', 'path', 'cycleway', 'pedestrian', 'residential', 'service', 'tertiary', 'secondary'].includes(r.k)) continue;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x1, z1] = r.pts[i], [x2, z2] = r.pts[i + 1], L = Math.hypot(x2 - x1, z2 - z1);
      for (let d = R() * 14; d < L; d += 14 + R() * 18) {
        if (R() < 0.45) continue;
        const t = d / L, nx = -(z2 - z1) / L, nz = (x2 - x1) / L, side = R() < 0.5 ? -1 : 1, off = r.w / 2 + 3 + R() * 4;
        const n = 1 + (R() * 3 | 0);
        for (let k = 0; k < n; k++) add(x1 + (x2 - x1) * t + nx * side * off + (R() - 0.5) * 6, z1 + (z2 - z1) * t + nz * side * off + (R() - 0.5) * 6);
      }
    }
  }
  // lawns and woods
  for (const a of world.areas) {
    if (a.k !== 'grass' && a.k !== 'wood') continue;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [x, z] of a.ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const n = Math.min(400, ((x1 - x0) * (z1 - z0)) / (a.k === 'wood' ? 70 : 900));
    for (let i = 0; i < n; i++) { const x = x0 + R() * (x1 - x0), z = z0 + R() * (z1 - z0); if (inside(x, z, a.ring)) add(x, z); }
  }
  // shuffle-trim to the quality cap, keeping OSM trees first
  const osmN = Math.min(out.length, world.trees.length);
  const rest = out.slice(osmN); for (let i = rest.length - 1; i > 0; i--) { const j = (R() * (i + 1)) | 0; [rest[i], rest[j]] = [rest[j], rest[i]]; }
  const trees = out.slice(0, osmN).concat(rest).slice(0, cap);
  for (const t of trees) {
    let u = R(), s = 0; t.sp = SPECIES.length - 1;
    for (let k = 0; k < SPECIES.length; k++) { s += SPECIES[k].w; if (u < s) { t.sp = k; break; } }
    const S = SPECIES[t.sp]; t.h = S.h[0] + R() * (S.h[1] - S.h[0]); t.r = t.h * (S.shape === 'broad' ? 0.42 : S.shape === 'cone' ? 0.26 : 0.34);
    t.col = S.cols[(R() * S.cols.length) | 0]; t.j = R(); t.y = heightAt(world, t.x, t.z); t.rot = R() * 6.28;
  }
  return trees;
}

export function buildTrees(trees, scene, quality) {
  const det = quality === 'low' ? 0 : 1;
  const geos = {
    round: new THREE.IcosahedronGeometry(1, det), broad: new THREE.IcosahedronGeometry(1, det), airy: new THREE.IcosahedronGeometry(1, 0),
    cone: new THREE.ConeGeometry(1, 1, 7),
  };
  const trunkG = new THREE.CylinderGeometry(0.16, 0.26, 1, 6); trunkG.translate(0, 0.5, 0);
  const leafM = patch(new THREE.MeshLambertMaterial({ color: '#ffffff' }), { leaf: true, snowAmt: 1.2 });
  const trunkM = patch(new THREE.MeshLambertMaterial({ color: '#4a3526' }));
  const meshes = [];
  const byShape = {};
  trees.forEach((t, i) => { const sh = SPECIES[t.sp].shape; (byShape[sh] ||= []).push(t); });
  const trunk = new THREE.InstancedMesh(trunkG, trunkM, trees.length); trunk.castShadow = quality !== 'low';
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  trees.forEach((t, i) => { m4.compose(new THREE.Vector3(t.x, t.y, t.z), q.identity(), new THREE.Vector3(1 + t.h / 14, t.h * 0.62, 1 + t.h / 14)); trunk.setMatrixAt(i, m4); });
  scene.add(trunk); meshes.push(trunk);
  const canopies = [];
  for (const [shape, list] of Object.entries(byShape)) {
    // airy trees are made of 3 smaller puffs, others of 1-2
    const puffs = shape === 'airy' ? 3 : shape === 'cone' ? 2 : 2;
    const im = new THREE.InstancedMesh(geos[shape], leafM, list.length * puffs);
    im.castShadow = quality === 'high'; im.receiveShadow = true;
    im.userData = { shape, list, puffs };
    scene.add(im); meshes.push(im); canopies.push(im);
  }
  const api = {
    meshes,
    setSeason(weather) {
      const snow = weather === 'snow', c = new THREE.Color();
      for (const im of canopies) {
        const { shape, list, puffs } = im.userData; let n = 0;
        for (const t of list) {
          for (let p = 0; p < puffs; p++) {
            let sx, sy, sz, ox = 0, oy, oz = 0;
            const bare = snow && shape !== 'cone' ? 0.62 : 1;
            if (shape === 'cone') { const k = p ? 0.7 : 1; sx = sz = t.r * k * 1.1; sy = t.h * (p ? 0.45 : 0.62); oy = t.h * (p ? 0.68 : 0.38) + sy / 2 - 0.1; }
            else if (shape === 'airy') { const a = t.rot + p * 2.1; sx = sz = t.r * 0.62 * bare; sy = t.r * 0.5 * bare; ox = Math.cos(a) * t.r * 0.45; oz = Math.sin(a) * t.r * 0.45; oy = t.h * (0.7 + 0.12 * p); }
            else { const a = t.rot + p * 3.1; const k = p ? 0.72 : 1; sx = sz = t.r * k * (shape === 'broad' ? 1.15 : 1) * bare; sy = t.r * k * 0.82 * bare; ox = p ? Math.cos(a) * t.r * 0.45 : 0; oz = p ? Math.sin(a) * t.r * 0.45 : 0; oy = t.h * (p ? 0.82 : 0.68); }
            e.set(0, t.rot + p, 0); q.setFromEuler(e);
            m4.compose(new THREE.Vector3(t.x + ox, t.y + oy, t.z + oz), q, new THREE.Vector3(sx, sy, sz));
            im.setMatrixAt(n, m4);
            c.set(t.col); if (snow && shape !== 'cone') c.lerp(new THREE.Color('#7a6656'), 0.7);
            c.offsetHSL((t.j - 0.5) * 0.03, 0, (t.j - 0.5) * 0.08 + (p ? 0.03 : 0)); im.setColorAt(n, c); n++;
          }
        }
        im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; im.computeBoundingSphere();
      }
    },
  };
  trunk.computeBoundingSphere();
  return api;
}

// Trunk collision: hashed points
export class PointHash {
  constructor(items, cell = 10) { this.cell = cell; this.m = new Map(); for (const it of items) { const k = this.k(it.x, it.z); let a = this.m.get(k); if (!a) this.m.set(k, a = []); a.push(it); } }
  k(x, z) { return Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell); }
  near(x, z, r, out = []) {
    out.length = 0; const c = this.cell;
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) {
      const a = this.m.get(i * 100003 + j); if (a) for (const it of a) if (Math.hypot(it.x - x, it.z - z) < r) out.push(it);
    }
    return out;
  }
}
