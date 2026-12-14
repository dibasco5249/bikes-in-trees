// Data loading, projection and 2D geometry helpers. All world units are metres; +x east, +z south.
export const LAT0 = 40.42737, LON0 = -86.91410;
const KX = 111320 * Math.cos(LAT0 * Math.PI / 180), KZ = 110574;
export const proj = (lat, lon) => [(lon - LON0) * KX, -(lat - LAT0) * KZ];
export const unproj = (x, z) => [LAT0 - z / KZ, LON0 + x / KX];

export function decode(p) { const r = []; for (let i = 0; i < p.length; i += 2) r.push([p[i] / 10, p[i + 1] / 10]); return r; }
export function ringArea(r) { let a = 0; for (let i = 0; i < r.length; i++) { const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length]; a += x1 * z2 - x2 * z1; } return a / 2; }
export function centroid(r) { let x = 0, z = 0; for (const p of r) { x += p[0]; z += p[1]; } return [x / r.length, z / r.length]; }
export function inside(x, z, r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i], [xj, zj] = r[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi + 1e-12) + xi) c = !c;
  }
  return c;
}
// Oriented bounding box from the longest edge direction.
export function obb(r) {
  let best = 0, ang = 0;
  for (let i = 0; i < r.length; i++) {
    const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length];
    const L = Math.hypot(x2 - x1, z2 - z1);
    if (L > best) { best = L; ang = Math.atan2(z2 - z1, x2 - x1); }
  }
  const c = Math.cos(ang), s = Math.sin(ang);
  let minU = 1e9, maxU = -1e9, minV = 1e9, maxV = -1e9;
  for (const [x, z] of r) { const u = x * c + z * s, v = -x * s + z * c; minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v); }
  const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
  return { cx: cu * c - cv * s, cz: cu * s + cv * c, w: maxU - minU, d: maxV - minV, ang };
}
export function rectRing(cx, cz, w, d, ang = 0) {
  const c = Math.cos(ang), s = Math.sin(ang), out = [];
  for (const [u, v] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) out.push([cx + u * c - v * s, cz + u * s + v * c]);
  return out;
}
// Deterministic RNG
export function rng(seed = 1) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1e9) / 1e9; }; }

// Uniform grid of segments for fast circle collision and "inside building" tests.
export class SegGrid {
  constructor(cell = 16) { this.cell = cell; this.map = new Map(); }
  key(i, j) { return i * 73856093 ^ j * 19349663; }
  add(x1, z1, x2, z2, ref) {
    const c = this.cell, i0 = Math.floor(Math.min(x1, x2) / c), i1 = Math.floor(Math.max(x1, x2) / c);
    const j0 = Math.floor(Math.min(z1, z2) / c), j1 = Math.floor(Math.max(z1, z2) / c);
    const seg = [x1, z1, x2, z2, ref];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = this.key(i, j); let a = this.map.get(k); if (!a) this.map.set(k, a = []); a.push(seg);
    }
  }
  near(x, z, out) {
    const c = this.cell, i = Math.floor(x / c), j = Math.floor(z / c);
    out.length = 0;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) { const a = this.map.get(this.key(i + di, j + dj)); if (a) for (const s of a) out.push(s); }
    return out;
  }
}

// ---------------- loading ----------------
export async function loadWorld(onProgress) {
  const lm = await (await fetch('data/landmarks.json')).json();
  let world = null;
  try {
    const r = await fetch('data/world.json', { cache: 'no-cache' });
    if (r.ok) {
      const total = +r.headers.get('content-length') || 0;
      if (r.body && total) {
        const reader = r.body.getReader(); const chunks = []; let got = 0;
        for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onProgress?.(got / total); }
        world = JSON.parse(new TextDecoder().decode(await new Blob(chunks).arrayBuffer()));
      } else world = await r.json();
    }
  } catch (e) { world = null; }
  if (!world || !world.buildings?.length) world = placeholderWorld(lm.list);
  return normalize(world, lm.list);
}

// A rough layout used only until real OSM data is baked: landmark boxes at approximate positions,
// footpaths linking them, scattered trees and racks. Clearly flagged in the HUD.
function placeholderWorld(list) {
  const R = rng(7), buildings = [], roads = [], landmarks = {}, racks = [], trees = [];
  const pts = list.map(L => proj(L.lat, L.lon));
  list.forEach((L, i) => {
    const [x, z] = pts[i];
    if (L.kind === 'engfountain' || L.kind === 'loebfountain') { landmarks[L.key] = { x: Math.round(x * 10), z: Math.round(z * 10), src: 'placeholder' }; return; }
    const ring = rectRing(x, z, L.w, L.d, 0);
    const p = []; for (const [a, b] of ring) p.push(Math.round(a * 10), Math.round(b * 10));
    landmarks[L.key] = { b: [buildings.length], src: 'placeholder' };
    buildings.push({ p, h: L.h, n: L.name, lm: L.key });
  });
  const enc = (a) => a.flatMap(([x, z]) => [Math.round(x * 10), Math.round(z * 10)]);
  const seen = new Set();
  pts.forEach((a, i) => {
    const order = pts.map((b, j) => [j, Math.hypot(b[0] - a[0], b[1] - a[1])]).filter(([j]) => j !== i).sort((u, v) => u[1] - v[1]).slice(0, 3);
    for (const [j] of order) {
      const k = Math.min(i, j) + ':' + Math.max(i, j); if (seen.has(k)) continue; seen.add(k);
      roads.push({ k: 'footway', w: 3.2, p: enc([a, pts[j]]) });
    }
    for (let r = 0; r < 2; r++) { const t = R() * 6.28; racks.push([Math.round((a[0] + Math.cos(t) * 45) * 10), Math.round((a[1] + Math.sin(t) * 45) * 10)]); }
  });
  for (let i = 0; i < 1400; i++) trees.push(Math.round((R() * 1700 - 1050) * 10), Math.round((R() * 1700 - 900) * 10));
  return { v: 1, placeholder: true, buildings, roads, areas: [{ k: 'grass', n: 'Memorial Mall', p: enc(rectRing(-15, 20, 110, 260, 0)) }], trees, racks, landmarks };
}

function normalize(w, list) {
  const lmByKey = Object.fromEntries(list.map(L => [L.key, L]));
  const buildings = w.buildings.map((b, i) => {
    let ring = decode(b.p);
    if (ringArea(ring) < 0) ring = ring.reverse(); // make counter-clockwise in (x, z) for outward normals
    const holes = (b.holes || []).map(decode);
    return { i, ring, holes, h: b.h, name: b.n || '', lm: b.lm || null, type: b.t || '', levels: b.l || 0, colour: b.c || '', rs: b.rs || '', c: centroid(ring) };
  });
  const landmarks = {};
  for (const L of list) {
    const r = w.landmarks?.[L.key];
    let ring = null, bIdx = [];
    if (r?.b) { bIdx = r.b; ring = buildings[r.b[0]].ring; } else if (r?.p) ring = decode(r.p);
    const [px, pz] = r && r.x != null ? [r.x / 10, r.z / 10] : (ring ? centroid(ring) : proj(L.lat, L.lon));
    const box = ring ? obb(ring) : { cx: px, cz: pz, w: L.w, d: L.d, ang: 0 };
    landmarks[L.key] = { ...L, x: box.cx, z: box.cz, box, bIdx, ring, src: r?.src || 'approx' };
    for (const i of bIdx) { buildings[i].lm = L.key; if (!w.buildings[i].hs || w.buildings[i].hs === 'g') buildings[i].h = Math.max(buildings[i].h, L.h * 0.85); }
  }
  return {
    placeholder: !!w.placeholder, buildings, landmarks, lmByKey,
    roads: (w.roads || []).map(r => ({ k: r.k, w: r.w, s: r.s || '', n: r.n || '', pts: decode(r.p) })),
    areas: (w.areas || []).map(a => ({ k: a.k, n: a.n || '', ring: decode(a.p) })),
    trees: decode(w.trees || []), racks: (w.racks || []).map(([x, z]) => [x / 10, z / 10]),
    bounds: { x0: -1265, x1: 772, z0: -1231, z1: 981 },
  };
}
