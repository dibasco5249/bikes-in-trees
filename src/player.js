import * as THREE from 'three';
import { patch, PAL } from './look.js';
import { inside } from './geo.js';
import { heightAt } from './ground.js';

export const LOOKS = {
  skin: ['#f1d1b5', '#e0b08c', '#c68d63', '#9a6440', '#6b4128'],
  hair: ['#2a1d16', '#5a3a22', '#a86a34', '#d8b46a', '#1d1d20', '#8a8f96'],
  top: ['#c9a15b', '#1d1d20', '#7a2a24', '#2c4a6e', '#4f6b3a', '#e9e3d6'],
  pants: ['#2c3445', '#1d1d20', '#6b5a44', '#4a4f57'],
  hat: ['none', 'beanie'],
};
export function loadLook() { try { return { skin: 1, hair: 0, top: 0, pants: 0, hat: 1, ...JSON.parse(localStorage.getItem('bit-look') || '{}') }; } catch (e) { return { skin: 1, hair: 0, top: 0, pants: 0, hat: 1 }; } }
export function saveLook(l) { try { localStorage.setItem('bit-look', JSON.stringify(l)); } catch (e) {} }

export class Player {
  constructor(world, grid, trunks, scene, bikeGeo) {
    Object.assign(this, { world, grid, trunks });
    this.pos = new THREE.Vector3(0, 0, 0); this.vel = new THREE.Vector3(); this.face = 0; this.phase = 0;
    this.mode = 'walk'; this.carry = null; this.ride = null;
    this.mats = {};
    for (const k of ['skin', 'hair', 'top', 'pants', 'shoe', 'hat']) this.mats[k] = patch(new THREE.MeshLambertMaterial({ color: '#fff' }), { snowAmt: 0.4 });
    this.mats.shoe.color.set('#2b2522');
    const g = this.root = new THREE.Group();
    const part = (w, h, d, m, x, y, z, parent = g) => { const geo = new THREE.BoxGeometry(w, h, d); geo.translate(0, -h / 2, 0); const mesh = new THREE.Mesh(geo, this.mats[m]); mesh.position.set(x, y, z); mesh.castShadow = true; parent.add(mesh); return mesh; };
    this.hips = new THREE.Group(); this.hips.position.y = 0.95; g.add(this.hips);
    this.torso = part(0.44, 0.56, 0.26, 'top', 0, 0.58, 0, this.hips);
    const neck = part(0.12, 0.06, 0.12, 'skin', 0, 0.62, 0, this.hips);
    this.head = new THREE.Group(); this.head.position.y = 0.62; this.hips.add(this.head);
    const hd = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.27, 0.25).translate(0, 0.19, 0), this.mats.skin); hd.castShadow = true; this.head.add(hd);
    const hair = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.1, 0.27).translate(0, 0.3, 0.01), this.mats.hair); this.head.add(hair);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.2, 0.06).translate(0, 0.2, 0.13), this.mats.hair); this.head.add(back);
    this.hat = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.9, 1.05).translate(0, 0.27, 0), this.mats.hat); this.head.add(this.hat);
    const limb = (x, y, w, h, m, parent) => { const p = new THREE.Group(); p.position.set(x, y, 0); parent.add(p); const L = part(w, h, w, m, 0, 0, 0, p); return { p, L }; };
    this.armL = limb(-0.29, 0.56, 0.12, 0.56, 'top', this.hips); this.armR = limb(0.29, 0.56, 0.12, 0.56, 'top', this.hips);
    part(0.1, 0.1, 0.1, 'skin', 0, -0.56, 0, this.armL.p); part(0.1, 0.1, 0.1, 'skin', 0, -0.56, 0, this.armR.p);
    this.legL = limb(-0.11, 0, 0.16, 0.9, 'pants', this.hips); this.legR = limb(0.11, 0, 0.16, 0.9, 'pants', this.hips);
    part(0.17, 0.08, 0.28, 'shoe', 0, -0.88, -0.05, this.legL.p); part(0.17, 0.08, 0.28, 'shoe', 0, -0.88, -0.05, this.legR.p);
    scene.add(g);
    this.rideMesh = new THREE.Mesh(bikeGeo, patch(new THREE.MeshLambertMaterial({ vertexColors: true, color: PAL.bikeTeal }), { snowAmt: 0 }));
    this.rideMesh.castShadow = true; this.rideMesh.visible = false; scene.add(this.rideMesh);
    this.setLook(loadLook());
    this._near = [];
  }
  setLook(l) { this.look = l; this.mats.skin.color.set(LOOKS.skin[l.skin]); this.mats.hair.color.set(LOOKS.hair[l.hair]); this.mats.top.color.set(LOOKS.top[l.top]); this.mats.pants.color.set(LOOKS.pants[l.pants]); this.mats.hat.color.set(LOOKS.top[(l.top + 2) % LOOKS.top.length]); this.hat.visible = l.hat === 1; }

  get radius() { return this.mode === 'bike' ? 0.6 : 0.38; }

  update(dt, inp, camYaw) {
    const bike = this.mode === 'bike', carrying = !!this.carry;
    let speed = bike ? (inp.sprint ? 13 : 8.5) : (inp.sprint && !carrying ? 7.2 : carrying ? 3.0 : 4.2);
    const fx = Math.sin(camYaw), fz = -Math.cos(camYaw), rx = Math.cos(camYaw), rz = Math.sin(camYaw);
    let mx = inp.x, my = inp.y; const ml = Math.hypot(mx, my); if (ml > 1) { mx /= ml; my /= ml; }
    const tx = (fx * my + rx * mx) * speed, tz = (fz * my + rz * mx) * speed;
    const acc = bike ? 2.2 : 10;
    this.vel.x += (tx - this.vel.x) * Math.min(1, dt * acc); this.vel.z += (tz - this.vel.z) * Math.min(1, dt * acc);
    const sp = Math.hypot(this.vel.x, this.vel.z);
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
    this.collide();
    this.pos.y = heightAt(this.world, this.pos.x, this.pos.z);
    if (sp > 0.3) {
      const want = Math.atan2(this.vel.x, -this.vel.z);
      let d = want - this.face; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.face += d * Math.min(1, dt * (bike ? 4 : 12));
    }
    this.phase += sp * dt / (bike ? 2.1 : 1.35);
    this.speed = sp;
    this.pose(dt);
  }

  collide() {
    const r = this.radius, p = this.pos;
    for (let it = 0; it < 3; it++) {
      for (const s of this.grid.near(p.x, p.z, this._near)) {
        const [x1, z1, x2, z2] = s, dx = x2 - x1, dz = z2 - z1, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.z - z1) * dz) / L2));
        const cx = x1 + t * dx, cz = z1 + t * dz, ex = p.x - cx, ez = p.z - cz, d = Math.hypot(ex, ez);
        if (d < r && d > 1e-6) { p.x += ex / d * (r - d); p.z += ez / d * (r - d); }
      }
    }
    for (const t of this.trunks.near(p.x, p.z, r + 0.45)) { const ex = p.x - t.x, ez = p.z - t.z, d = Math.hypot(ex, ez) || 1e-3, m = r + 0.32; if (d < m) { p.x += ex / d * (m - d); p.z += ez / d * (m - d); } }
    const b = this.world.bounds; p.x = Math.max(b.x0 + 3, Math.min(b.x1 - 3, p.x)); p.z = Math.max(b.z0 + 3, Math.min(b.z1 - 3, p.z));
  }

  pose(dt) {
    const { root, pos } = this, ph = this.phase * Math.PI * 2;
    root.position.copy(pos); root.rotation.y = -this.face;
    const bike = this.mode === 'bike';
    this.rideMesh.visible = bike;
    if (bike) {
      this.rideMesh.position.copy(pos); this.rideMesh.rotation.set(0, Math.PI / 2 - this.face, 0);
      this.hips.position.set(0, 0.98, 0.12); this.hips.rotation.x = 0; this.torso.rotation.x = 0; this.head.position.z = 0;
      const pd = Math.sin(ph), pd2 = Math.cos(ph);
      this.legL.p.rotation.x = 1.0 + pd * 0.45; this.legR.p.rotation.x = 1.0 - pd * 0.45;
      this.armL.p.rotation.x = this.armR.p.rotation.x = 1.05; this.armL.p.rotation.z = 0.1; this.armR.p.rotation.z = -0.1;
      this.hips.position.y = 0.98 + pd2 * 0.01;
      return;
    }
    const k = Math.min(1, this.speed / 4.2), sw = Math.sin(ph);
    this.hips.position.set(0, 0.95 + Math.abs(Math.cos(ph)) * 0.05 * k, 0); this.torso.rotation.x = -0.06 * k; this.head.position.z = 0;
    this.legL.p.rotation.x = sw * 0.62 * k; this.legR.p.rotation.x = -sw * 0.62 * k;
    if (this.carry) { this.armL.p.rotation.x = this.armR.p.rotation.x = Math.PI * 0.92; this.armL.p.rotation.z = -0.15; this.armR.p.rotation.z = 0.15; }
    else { this.armL.p.rotation.x = -sw * 0.5 * k; this.armR.p.rotation.x = sw * 0.5 * k; this.armL.p.rotation.z = 0.05; this.armR.p.rotation.z = -0.05; }
  }

  // Third-person camera with pull-in when a building is in the way.
  camera(cam, yaw, pitch, dt, aspect) {
    const bike = this.mode === 'bike', dist = bike ? 6.2 : 4.6;
    const tgt = new THREE.Vector3(this.pos.x, this.pos.y + (bike ? 1.9 : 1.6), this.pos.z);
    const fx = Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = Math.sin(yaw);
    const cp = Math.cos(pitch), spch = Math.sin(pitch);
    const sh = 0.45;
    let d = dist;
    for (let t = 0.6; t <= dist; t += 0.4) {
      const x = tgt.x - fx * cp * t + rx * sh, z = tgt.z - fz * cp * t + rz * sh, y = tgt.y + spch * t;
      let hit = y < heightAt(this.world, x, z) + 0.3;
      if (!hit) for (const s of this.grid.near(x, z, this._near)) if (y < s[4].h + 0.5 && inside(x, z, s[4].ring)) { hit = true; break; }
      if (hit) { d = Math.max(0.6, t - 0.4); break; }
    }
    this.camD = this.camD == null ? d : (d < this.camD ? d : this.camD + (d - this.camD) * Math.min(1, dt * 3));
    const D = this.camD;
    cam.position.set(tgt.x - fx * cp * D + rx * sh, tgt.y + spch * D, tgt.z - fz * cp * D + rz * sh);
    cam.lookAt(tgt.x + fx * 2 + rx * sh, tgt.y - 0.1 + spch * 0.0, tgt.z + fz * 2 + rz * sh);
    const base = aspect < 0.9 ? 72 : 55, want = base + (bike && this.speed > 9 ? 6 : 0);
    cam.fov += (want - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix();
  }
}
