import * as THREE from 'three';
import { patch, U } from './look.js';
import { rng } from './geo.js';

const GROUND = {
  fall: { base: '#5f8a3a', base2: '#71913f', grass: '#6a9440', wood: '#5f5a2c', parking: '#55565a', road: '#4b4b4f',
    foot: '#cfc6b6', plaza: '#d6ccb9', pitch: '#4f8a3a', track: '#9c5a3e', water: '#4d7486', sand: '#d8c79a', steps: '#bfb5a4',
    litter: ['#d2462a', '#e3832b', '#e5b53a', '#9a5a2a', '#c96a2a'] },
  snow: { base: '#eef1f6', base2: '#e2e7ef', grass: '#f2f4f8', wood: '#dfe3ea', parking: '#8d9198', road: '#5a5d63',
    foot: '#b9bec6', plaza: '#c4c8cf', pitch: '#e9edf3', track: '#d7d9de', water: '#5f7f90', sand: '#e9ecf1', steps: '#c4c8cf',
    litter: ['#9a5a2a', '#7d5a3a'] },
};

export function paintGround(world, weather, size) {
  const P = GROUND[weather === 'snow' ? 'snow' : 'fall'];
  const b = world.bounds, ex = b.x1 - b.x0, ez = b.z1 - b.z0, s = size / Math.max(ex, ez);
  const cv = document.createElement('canvas'); cv.width = Math.ceil(ex * s); cv.height = Math.ceil(ez * s);
  const g = cv.getContext('2d');
  const X = (x) => (x - b.x0) * s, Z = (z) => (z - b.z0) * s;
  const R = rng(11);
  g.fillStyle = P.base; g.fillRect(0, 0, cv.width, cv.height);
  // large patches, then mid noise
  for (const [n, r0, r1, a] of [[260, 40, 140, 0.22], [2600, 4, 18, 0.16]]) {
    for (let i = 0; i < n; i++) {
      g.globalAlpha = a * R(); g.fillStyle = R() < 0.5 ? P.base2 : P.grass;
      g.beginPath(); g.arc(R() * cv.width, R() * cv.height, (r0 + R() * (r1 - r0)) * s, 0, 6.283); g.fill();
    }
  }
  g.globalAlpha = 1;
  const poly = (ring) => { g.beginPath(); ring.forEach(([x, z], i) => i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z))); g.closePath(); };
  const order = ['grass', 'wood', 'sand', 'parking', 'plaza', 'pitch', 'track', 'water'];
  for (const k of order) for (const a of world.areas) if (a.k === k) { g.fillStyle = P[k] || P.grass; poly(a.ring); g.fill(); }
  // pitch lines
  g.strokeStyle = weather === 'snow' ? 'rgba(255,255,255,0)' : 'rgba(255,255,255,0.55)'; g.lineWidth = Math.max(1, 0.15 * s);
  for (const a of world.areas) if (a.k === 'pitch') { poly(a.ring); g.stroke(); }
  // leaf litter under trees (thin in snow)
  const litterN = weather === 'snow' ? 1 : 7;
  for (let i = 0; i < world.trees.length; i++) {
    const [x, z] = world.trees[i];
    for (let k = 0; k < litterN; k++) {
      const r = R() * 6, t = R() * 6.283; g.globalAlpha = 0.35 + R() * 0.4;
      g.fillStyle = P.litter[(R() * P.litter.length) | 0];
      g.fillRect(X(x + Math.cos(t) * r), Z(z + Math.sin(t) * r), Math.max(1, 0.9 * s), Math.max(1, 0.9 * s));
    }
  }
  g.globalAlpha = 1;
  // roads then paths (paths on top), with soft edges
  g.lineCap = 'round'; g.lineJoin = 'round';
  const isRoad = (k) => !['footway', 'path', 'cycleway', 'steps', 'pedestrian', 'track', 'bridleway'].includes(k);
  for (const pass of [0, 1]) for (const r of world.roads) {
    if ((pass === 0) !== isRoad(r.k)) continue;
    g.strokeStyle = r.k === 'steps' ? P.steps : r.k === 'pedestrian' ? P.plaza : isRoad(r.k) ? P.road : (r.s === 'gravel' || r.s === 'dirt' ? P.sand : P.foot);
    g.lineWidth = Math.max(1.2, r.w * s);
    g.beginPath(); r.pts.forEach(([x, z], i) => i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z))); g.stroke();
    if (isRoad(r.k) && r.w > 6 && weather !== 'snow') { // centre line
      g.strokeStyle = 'rgba(230,200,90,0.6)'; g.lineWidth = Math.max(1, 0.15 * s); g.setLineDash([3 * s, 4 * s]); g.stroke(); g.setLineDash([]);
    }
  }
  // fine brush
  const img = g.getImageData(0, 0, cv.width, cv.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (R() - 0.5) * 14; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(img, 0, 0);
  // brick paver circle round the Bell Tower
  const bt = world.landmarks.belltower;
  if (bt) { g.fillStyle = weather === 'snow' ? '#c9c2c0' : '#9a5848'; g.beginPath(); g.arc(X(bt.x), Z(bt.z), 13 * s, 0, 6.283); g.fill();
    g.strokeStyle = weather === 'snow' ? '#d8d6d4' : '#d8cbb0'; g.lineWidth = Math.max(1, 0.8 * s); for (const r of [6, 13]) { g.beginPath(); g.arc(X(bt.x), Z(bt.z), r * s, 0, 6.283); g.stroke(); } }
  // plazas around fountains
  for (const k of ['engfountain', 'loebfountain']) {
    const L = world.landmarks[k]; if (!L) continue;
    g.fillStyle = P.plaza; g.beginPath(); g.arc(X(L.x), Z(L.z), (k === 'engfountain' ? 22 : 15) * s, 0, 6.283); g.fill();
  }
  return { canvas: cv, s };
}

export function heightAt(world, x, z) {
  const L = world.landmarks.slayter; if (!L) return 0;
  // Slayter Hill: a grassy mound rising away from the stage
  const dx = x - L.x, dz = z - (L.z - 70), d = Math.hypot(dx, dz);
  if (d > 95) return 0;
  const t = 1 - d / 95; return 8 * t * t * (3 - 2 * t);
}

export function makeGround(world, weather, size) {
  const { canvas } = paintGround(world, weather, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.generateMipmaps = true;
  const b = world.bounds, ex = b.x1 - b.x0, ez = b.z1 - b.z0;
  const group = new THREE.Group();
  const m = patch(new THREE.MeshLambertMaterial({ map: tex }), { snowAmt: 0 });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(ex, ez), m);
  plane.rotation.x = -Math.PI / 2; plane.position.set((b.x0 + b.x1) / 2, 0, (b.z0 + b.z1) / 2); plane.receiveShadow = true;
  group.add(plane);
  const outerM = patch(new THREE.MeshLambertMaterial({ color: weather === 'snow' ? '#e6eaf1' : '#5d8638' }), { snowAmt: 0 });
  const outer = new THREE.Mesh(new THREE.RingGeometry(1, 9000, 4, 1), outerM);
  // a huge plane with a hole is overkill; just a big plane slightly lower
  outer.geometry.dispose(); outer.geometry = new THREE.PlaneGeometry(18000, 18000);
  outer.rotation.x = -Math.PI / 2; outer.position.y = -0.05; outer.receiveShadow = false;
  group.add(outer);
  // Slayter Hill mound
  const L = world.landmarks.slayter;
  if (L) {
    const geo = new THREE.CircleGeometry(95, 48, 0, Math.PI * 2); geo.rotateX(-Math.PI / 2);
    const seg = new THREE.CircleGeometry(95, 64); seg.dispose();
    const g2 = new THREE.PlaneGeometry(190, 190, 48, 48); g2.rotateX(-Math.PI / 2);
    const p = g2.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, heightAt(world, p.getX(i) + L.x, p.getZ(i) + L.z - 70) - (Math.hypot(p.getX(i), p.getZ(i)) > 94 ? 0.3 : 0.0));
    g2.computeVertexNormals();
    const hill = new THREE.Mesh(g2, patch(new THREE.MeshLambertMaterial({ color: weather === 'snow' ? '#eef1f6' : '#64903d' }), { leaf: true }));
    hill.position.set(L.x, 0.02, L.z - 70); hill.receiveShadow = true;
    group.add(hill);
  }
  group.userData.tex = tex;
  return group;
}
