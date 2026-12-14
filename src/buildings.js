import * as THREE from 'three';
import { Batch, patch, mat, PAL, U } from './look.js';
import { SegGrid, rng, inside, obb, ringArea } from './geo.js';

const CHUNK = 250;
const REPLACE = new Set(['belltower', 'stadium', 'slayter', 'arena']); // landmark kinds that replace the OSM extrusion

// Per-landmark style: wall colour, glass ratio, floor height, window spacing.
const STYLE = {
  classical: { wall: '#9a4b35', glass: 0.42, fh: 4.4, sp: 3.4 },
  union: { wall: '#94503a', glass: 0.38, fh: 4.2, sp: 3.6 },
  midcentury: { wall: '#cfc2a6', glass: 0.7, fh: 4.6, sp: 2.2 },
  armstrong: { wall: '#a35a3f', glass: 0.6, fh: 4.2, sp: 2.8 },
  modern: { wall: '#b07b5a', glass: 0.72, fh: 4.0, sp: 2.4 },
  uhall: { wall: '#a14a30', glass: 0.4, fh: 4.4, sp: 3.0 },
  elliott: { wall: '#9b4a33', glass: 0.3, fh: 5.5, sp: 4.0 },
  concrete: { wall: '#c4b8a2', glass: 0.78, fh: 3.8, sp: 1.7 },
  corec: { wall: '#9e5238', glass: 0.55, fh: 5.0, sp: 3.0 },
  brick: { wall: '#9b4a33', glass: 0.48, fh: 4.0, sp: 3.0 },
  arena: { wall: '#9a4e36', glass: 0.0, fh: 4, sp: 3 },
};
const MODERN_WALLS = { walc: '#c7a886', lawson: '#a6603f', rawls: '#ad6a48', hagle: '#b9906c', dudley: '#a8694a' };

export function buildBuildings(world, scene) {
  const chunks = new Map();
  const chunkOf = (x, z) => { const k = Math.floor(x / CHUNK) + ',' + Math.floor(z / CHUNK); let b = chunks.get(k); if (!b) chunks.set(k, b = new Batch()); return b; };
  const grid = new SegGrid(16);       // collision + "inside building" tests
  const anim = [];                    // animated bits (fountain jets)
  const R = rng(3);

  // ---------- generic extrusion ----------
  const stad = world.landmarks.rossade, stadRing = stad?.src === 'osm-area' ? stad.ring : null;
  for (const b of world.buildings) {
    const L = b.lm ? world.landmarks[b.lm] : null;
    if (L && REPLACE.has(L.kind)) continue;
    const stand = (stadRing && inside(b.c[0], b.c[1], stadRing)) || ['grandstand', 'stadium'].includes(b.type);
    const st = stand ? { wall: '#9fa3a8', glass: 0, fh: 4, sp: 3, roof: '#8c8f94' } : L ? { ...(STYLE[L.kind] || STYLE.brick) } : genericStyle(b, R);
    if (L && MODERN_WALLS[L.key]) st.wall = MODERN_WALLS[L.key];
    const h = L?.kind === 'arena' ? 12 : b.h;
    const B = chunkOf(b.c[0], b.c[1]);
    extrude(B, b.ring, b.holes, h, st);
    if (!L && !stand) pitchedRoof(B, b, h, st, R);
    for (const r of [b.ring, ...b.holes]) for (let i = 0; i < r.length; i++) {
      const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; grid.add(x1, z1, x2, z2, { ring: b.ring, h, name: b.name, lm: b.lm });
    }
  }

  // ---------- landmarks ----------
  for (const L of Object.values(world.landmarks)) {
    const B = chunkOf(L.x, L.z);
    L.hb = L.bIdx.length ? world.buildings[L.bIdx[0]].h : L.h;
    if (L.key === 'armstrong') L._fountain = world.landmarks.engfountain;
    const fn = LANDMARK[L.kind]; if (!fn) continue;
    const out = fn(B, L, world) || {};
    for (const c of out.colliders || []) addRingCollider(grid, c, out.h || 6);
    if (out.anim) anim.push(...out.anim);
  }

  const material = patch(new THREE.MeshLambertMaterial({ vertexColors: true }), { facade: true });
  const group = new THREE.Group();
  for (const B of chunks.values()) {
    if (!B.count) continue;
    const mesh = new THREE.Mesh(B.build(), material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  for (const a of anim) group.add(a.mesh);
  scene.add(group);
  return { group, grid, anim, material };
}

function genericStyle(b, R) {
  const small = Math.abs(b.ring.length) && b.h < 9;
  if (['house', 'detached', 'residential', 'semidetached_house', 'apartments'].includes(b.type) || (small && b.type !== 'university')) {
    const sid = ['#d9d2c3', '#c9c4b8', '#b9a58c', '#e6e1d6', '#8f9aa3', '#a7785a'];
    return { wall: sid[(R() * sid.length) | 0], glass: 0.35, fh: 3.0, sp: 3.2 };
  }
  const glassy = R() < 0.18;
  return { wall: glassy ? '#b48a68' : PAL.brick[(R() * PAL.brick.length) | 0], glass: glassy ? 0.7 : 0.4 + R() * 0.15, fh: 3.8 + R() * 0.5, sp: 2.6 + R() * 0.8 };
}

const tmpTri = [];
function extrude(B, ring, holes, h, st, y0 = 0) {
  const param = [st.fh, st.glass, st.sp, h];
  const wall = (r) => {
    let u = 0;
    for (let i = 0; i < r.length; i++) {
      const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length];
      const dx = x2 - x1, dz = z2 - z1, L = Math.hypot(dx, dz); if (L < 0.05) continue;
      const nx = dz / L, nz = -dx / L;
      const a = [x1, y0, z1], b2 = [x2, y0, z2], c = [x2, h, z2], d = [x1, h, z1];
      const p = [...a, ...c, ...b2, ...a, ...d, ...c];
      const n = []; for (let k = 0; k < 6; k++) n.push(nx, 0, nz);
      const f = [u, 0, u + L, h, u + L, 0, u, 0, u, h, u + L, h];
      B.tri(p, n, st.wall, f, param); u += L;
    }
  };
  wall(ring); for (const hr of holes) wall(hr.slice().reverse());
  // roof
  const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
  const hv = holes.map(hr => hr.map(([x, z]) => new THREE.Vector2(x, z)));
  let tris; try { tris = THREE.ShapeUtils.triangulateShape(contour, hv); } catch (e) { tris = []; }
  const all = [...contour, ...hv.flat()];
  const p = [], n = [], f = [];
  for (const [i, j, k] of tris) {
    let A = all[i], Bv = all[j], C = all[k];
    const cy = (Bv.x - A.x) * (C.y - A.y) - (Bv.y - A.y) * (C.x - A.x);
    if (cy > 0) { const t = Bv; Bv = C; C = t; } // make the face point up (+y)
    p.push(A.x, h, A.y, Bv.x, h, Bv.y, C.x, h, C.y); n.push(0, 1, 0, 0, 1, 0, 0, 1, 0); f.push(0, 0, 0, 0, 0, 0);
  }
  if (p.length) B.tri(p, n, st.roof || PAL.roofFlat, f, [0, 0, 0, 0]);
}

// Hip roof for near-rectangular footprints: always for houses, sometimes for older brick halls; OSM roof:shape wins.
function pitchedRoof(B, b, h, st, R) {
  const rs = b.rs, area = Math.abs(ringArea(b.ring));
  if (rs === 'flat' || b.holes.length || b.ring.length > 10 || area < 40 || area > 7000) return;
  const o = obb(b.ring); if (area / (o.w * o.d) < 0.82) return;
  const house = st.glass <= 0.36 || ['house', 'detached', 'residential', 'semidetached_house'].includes(b.type);
  const want = rs ? rs !== 'flat' : house ? true : (st.glass < 0.55 && R() < 0.4);
  if (!want) return;
  const rise = Math.min(o.w, o.d) * (house ? 0.38 : 0.24);
  hipRoof(B, { x: o.cx, z: o.cz, box: o }, h, rise, house ? ['#4a4e55', '#5a4a42', '#3f4247', '#6b5040'][(R() * 4) | 0] : SLATE, house ? 0.5 : 0.4);
}

function addRingCollider(grid, ring, h) {
  for (let i = 0; i < ring.length; i++) { const [x1, z1] = ring[i], [x2, z2] = ring[(i + 1) % ring.length]; grid.add(x1, z1, x2, z2, { ring, h }); }
}
const circleRing = (x, z, r, n = 16) => Array.from({ length: n }, (_, i) => [x + Math.cos(i / n * 6.283) * r, z + Math.sin(i / n * 6.283) * r]);
const rectR = (cx, cz, w, d, a) => { const c = Math.cos(a), s = Math.sin(a); return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([u, v]) => [cx + u * c - v * s, cz + u * s + v * c]); };

// ---------- primitive helpers (local frame: centre cx,cz rotated by ang) ----------
const BOX = new THREE.BoxGeometry(1, 1, 1);
function box(B, cx, cy, cz, sx, sy, sz, ang, color) { B.add(BOX, color, mat(cx, cy, cz, -ang, sx, sy, sz)); }
function cyl(B, x, y, z, rt, rb, h, seg, color, ang = 0) { B.add(new THREE.CylinderGeometry(rt, rb, h, seg), color, mat(x, y, z, -ang)); }
function local(L, u, v) { const c = Math.cos(L.box.ang), s = Math.sin(L.box.ang); return [L.x + u * c - v * s, L.z + u * s + v * c]; }
// The face of the landmark's box that looks toward (tx, tz): returns centre, outward normal and length.
function faceToward(L, tx = 0, tz = 0) {
  const { w, d, ang } = L.box, c = Math.cos(ang), s = Math.sin(ang);
  const faces = [[w / 2, 0, c, s, d], [-w / 2, 0, -c, -s, d], [0, d / 2, -s, c, w], [0, -d / 2, s, -c, w]];
  let best = null, bd = -1e9;
  for (const [u, v, nx, nz, len] of faces) {
    const fx = L.x + u * c - v * s, fz = L.z + u * s + v * c, dot = nx * (tx - fx) + nz * (tz - fz);
    if (dot > bd) { bd = dot; best = { x: fx, z: fz, nx, nz, len, ang: Math.atan2(nz, nx) + Math.PI / 2 }; }
  }
  return best;
}
function along(F, t, out) { const ax = -F.nz, az = F.nx; return [F.x + ax * t + F.nx * out, F.z + az * t + F.nz * out]; }
const faceAng = (F) => Math.atan2(F.nx, -F.nz); // box angle whose local +x runs along the face
function gable(B, x, y, z, w, h, depth, ang, color) {
  const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, h); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }); g.translate(0, 0, -depth / 2);
  B.add(g, color, mat(x, y, z, -ang)); g.dispose();
}
function hipRoof(B, L, y, rise, color, overhang = 0.8) {
  const { w, d } = L.box, W = w / 2 + overhang, D = d / 2 + overhang, r = Math.min(W, D) * 0.9;
  const long = W >= D;
  const P = (u, h, v) => { const [x, z] = local(L, u, v); return new THREE.Vector3(x, y + h, z); };
  const c = [P(-W, 0, -D), P(W, 0, -D), P(W, 0, D), P(-W, 0, D)];
  const r1 = long ? P(-W + r, rise, 0) : P(0, rise, -D + r), r2 = long ? P(W - r, rise, 0) : P(0, rise, D - r);
  const tris = long ? [[c[0], r1, r2], [c[0], r2, c[1]], [c[1], r2, c[2]], [c[2], r2, r1], [c[2], r1, c[3]], [c[3], r1, c[0]]]
    : [[c[0], r1, c[1]], [c[1], r1, r2], [c[1], r2, c[2]], [c[2], r2, c[3]], [c[3], r2, r1], [c[3], r1, c[0]]];
  const g = new THREE.BufferGeometry(); const pos = [];
  for (let [a, b, cc] of tris) {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(cc, a));
    if (n.y < 0) { const t = b; b = cc; cc = t; }
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, cc.x, cc.y, cc.z);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  B.add(g, color, null); g.dispose();
}
function columns(B, F, n, spacing, y0, h, r, color, out = 2.6) {
  for (let i = 0; i < n; i++) { const t = (i - (n - 1) / 2) * spacing; const [x, z] = along(F, t, out); cyl(B, x, y0 + h / 2, z, r * 0.9, r, h, 10, color); }
}
function water(x, y, z, r) {
  const m = new THREE.Mesh(new THREE.CircleGeometry(r, 40).rotateX(-Math.PI / 2), patch(new THREE.MeshLambertMaterial({ color: '#5d8fa3', emissive: '#18323c' }), { snowAmt: 0 }));
  m.position.set(x, y, z); m.receiveShadow = true; return m;
}
const JET_M = new THREE.MeshLambertMaterial({ color: '#f2f8fb', emissive: '#6d8790', transparent: true, opacity: 0.78, depthWrite: false });
function jet(x, y, z, r, h) {
  const g = new THREE.CylinderGeometry(r * 0.12, r * 0.22, h, 8, 1, true); g.translate(0, h / 2, 0);
  const top = new THREE.SphereGeometry(r * 0.55, 10, 6); top.scale(1, 0.7, 1); top.translate(0, h, 0);
  const m = new THREE.Mesh(g, JET_M); m.add(new THREE.Mesh(top, JET_M));
  m.position.set(x, y, z); return m;
}
// low basin: an open wall plus a flat coping ring, so the water inside stays visible
function basin(B, x, z, r, h, color) {
  B.add(new THREE.CylinderGeometry(r, r, h, 48, 1, true), color, mat(x, h / 2, z));
  B.add(new THREE.CylinderGeometry(r - 0.5, r - 0.5, h, 48, 1, true), color, mat(x, h / 2, z));
  const ring = new THREE.RingGeometry(r - 0.5, r, 48, 1); ring.rotateX(-Math.PI / 2); B.add(ring, color, mat(x, h, z));
}

const BRICK = '#9b4a33', STONE = PAL.limestone, SLATE = PAL.slate, BRONZE = '#6b5a3a', DARK = '#2a1d17';

const LANDMARK = {
  belltower(B, L) { // brick shaft, cream limestone clock stage + open arched belfry, steep red-brown pyramid roof
    const { x, z } = L, a = L.box.w < 15 ? L.box.ang : 0, CREAM = '#e4dccb', ROOF = '#8a3d2c';
    const c = Math.cos(a), sn = Math.sin(a), at = (u, v) => [x + u * c - v * sn, z + u * sn + v * c];
    box(B, x, 0.6, z, 6.6, 1.2, 6.6, a, STONE);
    box(B, x, 15.1, z, 5.6, 28, 5.6, a, '#8c3a28');
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const [px, pz] = at(u * 2.55, v * 2.55); box(B, px, 15.1, pz, 0.9, 28, 0.9, a, '#9a4430'); } // corner pilasters
    for (const y of [1.5, 29.3]) box(B, x, y, z, 6.1, 0.6, 6.1, a, CREAM);
    box(B, x, 32.3, z, 6.0, 5.4, 6.0, a, CREAM);                       // clock stage
    for (let k = 0; k < 4; k++) {
      const t = a + k * Math.PI / 2, nx = Math.cos(t), nz = Math.sin(t);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(nx, 0, nz));
      B.add(new THREE.CylinderGeometry(1.95, 1.95, 0.12, 32), '#3a302a', new THREE.Matrix4().compose(new THREE.Vector3(x + nx * 3.03, 32.4, z + nz * 3.03), q, new THREE.Vector3(1, 1, 1)));
      B.add(new THREE.CylinderGeometry(1.75, 1.75, 0.14, 32), '#f6f2e8', new THREE.Matrix4().compose(new THREE.Vector3(x + nx * 3.06, 32.4, z + nz * 3.06), q, new THREE.Vector3(1, 1, 1)));
      box(B, x + nx * 3.15, 32.85, z + nz * 3.15, 0.12, 1.0, 0.12, t, '#2a2420');
      box(B, x + nx * 3.15, 32.4, z + nz * 3.15, 0.1, 0.1, 1.3, t, '#2a2420');
    }
    box(B, x, 35.3, z, 6.5, 0.6, 6.5, a, CREAM);                        // cornice
    box(B, x, 38.6, z, 3.9, 6.0, 3.9, a, '#3a302a');                    // open belfry (shadowed interior)
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const [px, pz] = at(u * 2.3, v * 2.3); box(B, px, 38.6, pz, 1.7, 6.0, 1.7, a, CREAM); }
    for (let k = 0; k < 4; k++) { // slender central mullion + round arch heads on each face
      const t = a + k * Math.PI / 2, nx = Math.cos(t), nz = Math.sin(t);
      box(B, x + nx * 2.45, 38.2, z + nz * 2.45, 0.6, 5.2, 0.6, t, CREAM);
      for (const o of [-0.95, 0.95]) { const tx = -nz * o, tz = nx * o; B.add(new THREE.CylinderGeometry(0.92, 0.92, 0.5, 16, 1, false, 0, Math.PI), CREAM, new THREE.Matrix4().compose(new THREE.Vector3(x + nx * 2.45 + tx, 40.9, z + nz * 2.45 + tz), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(nx, 0, nz)), new THREE.Vector3(1, 1, 1))); }
      box(B, x + nx * 2.45, 41.2, z + nz * 2.45, 0.5, 0.8, 4.6, t, CREAM);
    }
    cyl(B, x, 38.4, z, 0.8, 1.15, 1.6, 14, '#8a6a32');
    box(B, x, 42.0, z, 6.4, 0.9, 6.4, a, CREAM);
    B.add(new THREE.ConeGeometry(4.3, 5.4, 4), ROOF, mat(x, 45.15, z, -a + Math.PI / 4));
    cyl(B, x, 48.2, z, 0.04, 0.12, 1.4, 6, '#c9a15b');
    return { colliders: [rectR(x, z, 6.0, 6.0, a)], h: 49 };
  },
  classical(B, L) { // Hovde Hall
    const F = faceToward(L, 0, 0), ang = faceAng(F), H = L.hb;
    const [sx, sz] = along(F, 0, 3.2);
    box(B, sx, 0.5, sz, 22, 1, 6.5, ang, STONE);
    columns(B, F, 6, 3.6, 1, 11, 0.55, '#e3d8c2', 2.6);
    const [ex, ez] = along(F, 0, 2.6);
    box(B, ex, 12.5, ez, 22, 1.6, 6, ang, STONE);
    gable(B, ex, 13.3, ez, 22.5, 4.2, 6.2, ang, STONE);
    hipRoof(B, L, H, 5, SLATE, 0.6);
  },
  union(B, L) { // PMU: collegiate gothic, crenellated, central tower
    const H = L.hb, { w, d } = L.box;
    for (const [u0, v0, u1, v1] of [[-w / 2, -d / 2, w / 2, -d / 2], [w / 2, -d / 2, w / 2, d / 2], [w / 2, d / 2, -w / 2, d / 2], [-w / 2, d / 2, -w / 2, -d / 2]]) {
      const len = Math.hypot(u1 - u0, v1 - v0), n = Math.floor(len / 3);
      for (let i = 0; i < n; i += 2) { const t = (i + 0.5) / n; const [x, z] = local(L, u0 + (u1 - u0) * t, v0 + (v1 - v0) * t); box(B, x, H + 0.6, z, 1.4, 1.2, 1.4, L.box.ang, STONE); }
    }
    const F = faceToward(L, 0, 0), [tx, tz] = along(F, 0, -6);
    box(B, tx, (H + 13) / 2, tz, 10, H + 13, 10, faceAng(F), '#8f4a35');
    box(B, tx, H + 13.4, tz, 10.8, 0.8, 10.8, faceAng(F), STONE);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const [px, pz] = along(F, u * 4.6, -6 + v * 4.6); box(B, px, H + 14.6, pz, 1.4, 1.8, 1.4, faceAng(F), STONE); }
    // tall gothic windows on the tower: dark slots
    const fa = faceAng(F), [fx, fz] = along(F, 0, -0.85);
    box(B, fx, (H + 12) / 2, fz, 7.2, H + 12, 0.5, fa, '#ddd3bf');                       // limestone centrepiece up the tower front
    for (let i = -2; i <= 2; i++) { const [px, pz] = along(F, i * 1.15, -0.55); box(B, px, H * 0.62 + 4, pz, 0.8, H * 0.55, 0.2, fa, '#34414b'); } // tall window bay
    box(B, ...along(F, 0, -0.55).flatMap((v, k) => k ? [H * 0.62 + 4 + H * 0.29, v] : [v]), 6, 0.5, 0.25, fa, '#ddd3bf');
    const [ax, az] = along(F, 0, -0.5); box(B, ax, 2.6, az, 3, 5.2, 0.25, fa, '#3a2c25');
    B.add(new THREE.ConeGeometry(1.5, 2.2, 3), '#3a2c25', new THREE.Matrix4().compose(new THREE.Vector3(ax, 6.2, az), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -fa, 0)), new THREE.Vector3(1, 1, 0.12))); // pointed arch head
  },
  midcentury(B, L) { // Stewart Center: long stone block with an entrance canopy
    const F = faceToward(L, 0, 0), [x, z] = along(F, 0, 4);
    box(B, x, 4.2, z, Math.min(40, F.len * 0.5), 0.6, 8, faceAng(F), '#e6dccb');
    for (const t of [-15, -5, 5, 15]) { const [px, pz] = along(F, t, 7.4); cyl(B, px, 2.1, pz, 0.25, 0.25, 4.2, 8, '#d8d4cc'); }
  },
  engfountain(B, L) { // Youngman's 1989 sculpture: tall curved white concrete fins round a central jet, low wing walls
    const { x, z } = L, anim = [], W2 = '#ebe6dc', a0 = L.box?.ang || 0;
    basin(B, x, z, 12.5, 0.6, STONE);
    anim.push({ mesh: water(x, 0.4, z, 12), kind: 'still' });
    const fin = (h, w) => { const sh = new THREE.Shape(); sh.moveTo(-w / 2, 0); sh.lineTo(w / 2, 0); sh.quadraticCurveTo(w * 0.15, h * 0.55, w * 0.35, h); sh.lineTo(0, h * 0.97); sh.quadraticCurveTo(-w * 0.6, h * 0.5, -w / 2, 0);
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.55, bevelEnabled: false }); g.translate(0, 0, -0.275); return g; };
    const fins = [[11.6, 0.0, 2.6], [10.2, 0.8, 3.2], [8.4, 1.6, 3.6], [10.8, 2.4, 2.8], [7.2, 3.1, 3.8], [9.6, 3.9, 3.0], [11.0, 4.7, 2.7], [8.0, 5.5, 3.5]];
    for (const [h, t0, r] of fins) {
      const t = t0 + a0, g = fin(h, 1.9 + h * 0.06);
      B.add(g, W2, new THREE.Matrix4().compose(new THREE.Vector3(x + Math.cos(t) * r, 0.5, z + Math.sin(t) * r), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -t, 0)), new THREE.Vector3(1, 1, 1))); g.dispose();
    }
    for (const side of [-1, 1]) { // long low wedge walls sloping out to the lawn on two sides
      const t = a0 + (side < 0 ? Math.PI : 0), sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(14, 0); sh.lineTo(0, 3.2); sh.closePath();
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.9, bevelEnabled: false }); g.translate(4, 0, -0.45);
      B.add(g, '#e2ddd2', new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -t, 0)), new THREE.Vector3(1, 1, 1))); g.dispose();
    }
    const j = jet(x, 0.5, z, 1.4, 9.5); anim.push({ mesh: j, kind: 'jet' });
    return { colliders: [circleRing(x, z, 12.5, 20)], h: 1.2, anim };
  },
  loebfountain(B, L) { // wide low basin in a paved plaza: tall central plume ringed by jets
    const { x, z } = L, anim = [];
    basin(B, x, z, 10.5, 0.55, STONE);
    anim.push({ mesh: water(x, 0.35, z, 10), kind: 'still' });
    cyl(B, x, 0.6, z, 2.2, 2.6, 0.8, 20, STONE);
    anim.push({ mesh: jet(x, 1.0, z, 2.2, 7.5), kind: 'jet' });
    for (let k = 0; k < 12; k++) { const t = k * Math.PI / 6; anim.push({ mesh: jet(x + Math.cos(t) * 4.2, 0.4, z + Math.sin(t) * 4.2, 0.6, 3.2), kind: 'jet' }); }
    for (let k = 0; k < 16; k++) { const t = k * Math.PI / 8 + 0.2; anim.push({ mesh: jet(x + Math.cos(t) * 7.6, 0.4, z + Math.sin(t) * 7.6, 0.35, 1.4), kind: 'jet' }); }
    return { colliders: [circleRing(x, z, 10.5, 18)], h: 0.9, anim };
  },
  stadium(B, L) {
    if (L.src === 'osm-area') { // the real grandstands come from OSM; add the field, lines and lights, aligned to the bowl
      const a = L.box.ang, at = (u, v) => local(L, u, v);
      box(B, L.x, 0.03, L.z, 112, 0.06, 52, a, '#4f8a3a');
      for (let i = -5; i <= 5; i++) { const [x, z] = at(i * 9.14, 0); box(B, x, 0.07, z, 0.25, 0.03, 48.8, a, '#eef0e8'); }
      for (const e of [-1, 1]) { const [x, z] = at(e * 50.3, 0); box(B, x, 0.065, z, 9.1, 0.04, 48.8, a, '#3f7330'); }
      for (const [u, v] of [[-70, -48], [70, -48], [-70, 48], [70, 48]]) { const [x, z] = at(u, v); cyl(B, x, 20, z, 0.6, 0.8, 40, 8, '#8a8d92'); box(B, x, 40.5, z, 6, 3, 0.8, Math.atan2(L.z - z, L.x - x) + Math.PI / 2, '#d8dade'); }
      return {};
    }
// Ross–Ade: bowl of stands around a field, press box on the west side
    const x = L.x, z = L.z, a = 0, cols = [];
    box(B, x, 0.03, z, 50, 0.06, 110, a, '#4f8a3a');
    for (let i = -5; i <= 5; i++) box(B, x, 0.07, z + i * 9.1, 49, 0.03, 0.25, a, '#eef0e8');
    for (const e of [-1, 1]) box(B, x, 0.065, z + e * 50.3, 49, 0.04, 9, a, '#3f7330');
    const rows = 16, step = 1.0, rise = 0.85;
    for (const [side, len, off, horiz] of [[1, 120, 34, false], [-1, 120, 34, false], [1, 62, 66, true], [-1, 62, 66, true]]) {
      for (let r = 0; r < rows; r++) {
        const o = off + r * step, y = r * rise + rise / 2;
        const col = r % 4 === 3 ? '#c9a15b' : '#9fa3a8';
        if (horiz) box(B, x, y, z + side * o, len + r * 2, rise, step + 0.02, a, col);
        else box(B, x + side * o, y, z, step + 0.02, rise, len, a, col);
      }
      const depth = rows * step, mid = off + depth / 2, H = rows * rise;
      if (horiz) { box(B, x, H / 2, z + side * (off + depth + 0.5), len + rows * 2, H, 1, a, '#8c8f94'); cols.push(rectR(x, z + side * mid, len + rows * 2, depth + 1, 0)); }
      else { box(B, x + side * (off + depth + 0.5), H / 2, z, 1, H, len, a, '#8c8f94'); cols.push(rectR(x + side * mid, z, depth + 1, len, 0)); }
    }
    const pb = x - (34 + rows * step + 4); box(B, pb, 20, z, 8, 10, 100, a, '#7b7f86'); box(B, pb + 4.05, 21, z, 0.1, 4, 96, a, '#3e5566');
    for (let k = 0; k < 4; k++) { const px = x + (k % 2 ? 1 : -1) * 62, pz = z + (k < 2 ? 1 : -1) * 72; cyl(B, px, 18, pz, 0.6, 0.8, 36, 8, '#8a8d92'); box(B, px, 36.5, pz, 6, 3, 0.8, Math.atan2(z - pz, x - px) + Math.PI / 2, '#d8dade'); }
    cols.push(rectR(pb, z, 8, 100, 0));
    return { colliders: cols, h: 14 };
  },
  arena(B, L) { // Mackey: circular arena under a domed aluminum roof
    const r = Math.max(45, Math.min(L.box.w, L.box.d) / 2), x = L.x, z = L.z;
    B.add(new THREE.CylinderGeometry(r, r, 12, 56, 1, true), '#9a4e36', mat(x, 6, z));
    B.add(new THREE.CylinderGeometry(r + 0.6, r + 0.6, 1, 56, 1, true), STONE, mat(x, 12.2, z));
    for (let k = 0; k < 4; k++) { const t = k * Math.PI / 2 + 0.4; box(B, x + Math.cos(t) * (r + 1), 2.5, z + Math.sin(t) * (r + 1), 8, 5, 2, t + Math.PI / 2, '#2d3a44'); }
    for (let k = 0; k < 40; k++) { if (k % 10 === 0) continue; const t = k / 40 * Math.PI * 2; box(B, x + Math.cos(t) * (r + 0.05), 6.8, z + Math.sin(t) * (r + 0.05), 1.1, 7.5, 0.2, t + Math.PI / 2, '#3a4650'); }
    const cap = Math.PI * 0.4, g = new THREE.SphereGeometry(1, 56, 12, 0, Math.PI * 2, 0, cap), R = (r + 1.5) / Math.sin(cap);
    B.add(g, '#a99c88', mat(x, 12.6 - R * 0.5 * Math.cos(cap), z, 0, R, R * 0.5, R)); g.dispose();
    return { colliders: [circleRing(x, z, r, 28)], h: 30 };
  },
  armstrong(B, L) { // signature: a soaring copper-red peaked roof over a tall glass atrium; brick body with a cream top band
    const fe = L.box && L._fountain, F = faceToward(L, fe ? fe.x : 0, fe ? fe.z : 0), ang = faceAng(F), H = L.hb;
    const [bx, bz] = along(F, 0, -0.4); box(B, bx, H - 1.6, bz, F.len * 0.98, 3.2, 1.2, ang, '#e2d8c4');     // cream band
    const [gx, gz] = along(F, 0, 6); box(B, gx, (H + 4) / 2, gz, 24, H + 4, 12, ang, '#4a6678');
    for (let i = -4; i <= 4; i++) { const [px, pz] = along(F, i * 2.9, 12.05); box(B, px, (H + 4) / 2, pz, 0.22, H + 4, 0.22, ang, '#d6d8d8'); }
    const roof = new THREE.Shape(); roof.moveTo(-15, 0); roof.lineTo(15, 0); roof.lineTo(0, 22); roof.closePath();
    const g = new THREE.ExtrudeGeometry(roof, { depth: 20, bevelEnabled: false }); g.translate(0, 0, -10);
    const [rx, rz] = along(F, 0, 6.5);
    B.add(g, '#8b3a2a', new THREE.Matrix4().compose(new THREE.Vector3(rx, H + 3.5, rz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -ang, 0)), new THREE.Vector3(1, 1, 1))); g.dispose();
    const [sx, sz] = along(F, 18, 24);  // seated astronaut statue on a plinth
    box(B, sx, 0.6, sz, 2.2, 1.2, 1.6, ang, STONE);
    box(B, sx, 1.6, sz, 0.9, 0.9, 0.6, ang, BRONZE);
    box(B, sx, 2.4, sz, 0.7, 0.9, 0.45, ang, BRONZE);
    B.add(new THREE.SphereGeometry(0.28, 12, 10), BRONZE, mat(sx, 3.1, sz));
    return { colliders: [rectR(sx, sz, 2.2, 1.6, ang), rectR(gx, gz, 24, 12, ang)], h: H + 4 };
  },
  modern(B, L) {
    const F = faceToward(L, 0, 0), ang = faceAng(F), [x, z] = along(F, F.len * 0.25, 2.5);
    box(B, x, L.hb * 0.45, z, Math.min(18, F.len * 0.35), L.hb * 0.9, 5, ang, '#3e5566');
    box(B, x, L.hb * 0.9 + 0.3, z, Math.min(18, F.len * 0.35) + 1, 0.6, 6, ang, '#d6d2ca');
  },
  uhall(B, L) { // 1877 Second Empire hall: steep dark mansard with dormers and a pointed central tower
    const { w, d, ang } = L.box, H = L.hb;
    box(B, L.x, H + 2.2, L.z, w - 0.6, 4.4, d - 0.6, ang, '#3e4248');
    for (const side of [-1, 1]) for (let i = -3; i <= 3; i++) { const [px, pz] = local(L, i * (w / 8), side * (d / 2 - 0.1)); box(B, px, H + 2.4, pz, 1.4, 2.2, 0.6, ang, '#e6dfd0'); }
    hipRoof(B, { ...L, box: { ...L.box, w: w - 4, d: d - 4 } }, H + 4.4, 2.2, '#4a4e55', 0.2);
    box(B, L.x, H + 7, L.z, 5.5, 14, 5.5, ang, '#9e4a32');
    box(B, L.x, H + 14.2, L.z, 6.2, 0.6, 6.2, ang, '#e6dfd0');
    B.add(new THREE.ConeGeometry(4.2, 9, 4), '#3e4248', mat(L.x, H + 19, L.z, -ang + Math.PI / 4));
    cyl(B, L.x, H + 24.2, L.z, 0.04, 0.1, 1.6, 6, '#c9a15b');
  },
  elliott(B, L) {
    const F = faceToward(L, 0, 0), ang = faceAng(F), W = Math.min(F.len * 0.7, 44), H = Math.max(18, L.hb) * 0.92;
    const [x, z] = along(F, 0, 1.8); box(B, x, H / 2, z, W, H, 3.6, ang, STONE);
    for (const t of [-W / 4, 0, W / 4]) { // three tall round-headed entrance arches
      const [px, pz] = along(F, t, 3.65), aw = W / 6;
      box(B, px, 5, pz, aw, 10, 0.2, ang, '#3a2c25');
      B.add(new THREE.CylinderGeometry(aw / 2, aw / 2, 0.2, 20), '#3a2c25', new THREE.Matrix4().compose(new THREE.Vector3(px, 10, pz), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(F.nx, 0, F.nz)), new THREE.Vector3(1, 1, 1)));
    }
    const [rx, rz] = along(F, 0, -L.box.d * 0.55); box(B, rx, (L.hb + 9) / 2, rz, 26, L.hb + 9, 20, ang, '#93472f');
  },
  concrete() {},
  corec(B, L) {
    const F = faceToward(L, 0, 0), ang = faceAng(F), [x, z] = along(F, 0, 1.5);
    box(B, x, L.hb * 0.5, z, F.len * 0.55, L.hb, 3, ang, '#41596a');
    for (let i = -6; i <= 6; i++) { const [px, pz] = along(F, i * F.len * 0.55 / 13, 3.05); box(B, px, L.hb * 0.5, pz, 0.25, L.hb, 0.2, ang, '#d6d6d2'); }
  },
  brick() {},
  slayter(B, L) { // 1964 bandshell: concrete roof hung by steel cables from a tall steel tripod
    const x = L.x, z = L.z, sh = new THREE.Shape();
    sh.moveTo(-8.5, -7); sh.lineTo(-5, 7); sh.lineTo(5, 7); sh.lineTo(8.5, -7); sh.closePath(); // 17 m front (north, facing the hill), 10 m back, 14 m deep
    const stage = new THREE.ExtrudeGeometry(sh, { depth: 1.4, bevelEnabled: false }); stage.rotateX(Math.PI / 2); stage.translate(0, 1.4, 0);
    B.add(stage, '#bdb3a3', mat(x, 0, z)); stage.dispose();
    box(B, x, 4.5, z + 7.4, 10.5, 9, 0.8, 0, '#9a9086');
    const roof = new THREE.ExtrudeGeometry((() => { const r = new THREE.Shape(); r.moveTo(-11, -9); r.lineTo(-6.5, 8); r.lineTo(6.5, 8); r.lineTo(11, -9); r.closePath(); return r; })(), { depth: 0.7, bevelEnabled: false });
    roof.rotateX(Math.PI / 2); B.add(roof, '#d7d1c6', mat(x, 11.5, z, 0, 1, 1, 1, -0.12, 0)); roof.dispose();
    const apex = new THREE.Vector3(x, 32, z + 2), feet = [[-16, -8], [16, -8], [0, 18]];
    const strut = (a, b2, r, c) => { const d = new THREE.Vector3().subVectors(b2, a), L2 = d.length(); B.add(new THREE.CylinderGeometry(r, r, L2, 8), c, new THREE.Matrix4().compose(a.clone().add(b2).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), new THREE.Vector3(1, 1, 1))); };
    for (const [u, v] of feet) strut(new THREE.Vector3(x + u, 0, z + v), apex, 0.45, '#7a7e84');
    for (const [u, v] of [[-10, -8.5], [10, -8.5], [-6, 7.5], [6, 7.5]]) strut(apex, new THREE.Vector3(x + u, 11.6 + (v < 0 ? 1 : -1), z + v), 0.05, '#c9ccd0');
    return { colliders: [rectR(x, z, 17, 14, 0), ...feet.map(([u, v]) => circleRing(x + u, z + v, 0.8, 6))], h: 1.4 };
  },
};
