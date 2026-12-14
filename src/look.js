import * as THREE from 'three';

// Shared uniforms every patched material reads.
export const U = {
  uTime: { value: 0 }, uSnow: { value: 0 }, uWet: { value: 0 }, uNight: { value: 0 },
  uHorizon: { value: new THREE.Color('#f1dfb8') }, uGlass: { value: new THREE.Color('#3e5566') },
  uSnowCol: { value: new THREE.Color('#f4f6fb') },
};

export const PAL = {
  brick: ['#9b4a33', '#a85a3c', '#86402d', '#94503a', '#a04530'], limestone: '#d8cbb0', slate: '#4a4e55',
  concrete: '#bdb2a0', roofFlat: '#6d6a66', glass: '#3e5566',
  leaves: ['#d2462a', '#e3832b', '#e5b53a', '#9a5a2a', '#c9352a', '#e9a03a', '#7f8a35'],
  bikeTeal: '#1fa58f', gold: '#c9a15b',
};

// Time of day: hour -> sky top, horizon, sun colour/intensity, hemi sky/ground, sun elevation (deg).
const KEYS = [
  [5.5, '#1c2440', '#4a4660', '#ff9a5a', 0.0, '#2a3456', '#1a1612', -4],
  [7.0, '#5d7fb8', '#f3c79a', '#ffb070', 1.4, '#8aa0c8', '#5a4030', 8],
  [10,  '#4f86cf', '#e9e1c8', '#fff0d6', 2.6, '#a9c1e2', '#6b5838', 30],
  [13,  '#4a84d0', '#efe3c4', '#fff3df', 2.8, '#b3c8e6', '#6e5a3a', 36],
  [16,  '#5a86c4', '#f4d6a0', '#ffd49a', 2.4, '#a7b8d8', '#6a4c2e', 20],
  [17.6,'#6c79a8', '#f8b878', '#ff9e58', 1.7, '#9a98b8', '#5e3e28', 6],
  [18.6,'#3a3f6a', '#c7766a', '#ff7a50', 0.4, '#5a5a86', '#2e2420', -2],
  [20,  '#0e1430', '#2a3050', '#8090c0', 0.0, '#6676ad', '#3e3a36', -14],
  [24,  '#0a1028', '#1c2240', '#8090c0', 0.0, '#5e6ea5', '#3a3633', -30],
];
const ca = new THREE.Color(), cb = new THREE.Color();
function lerpKey(h) {
  if (h < KEYS[0][0]) h = KEYS[0][0];
  let i = 0; while (i < KEYS.length - 2 && h > KEYS[i + 1][0]) i++;
  const a = KEYS[i], b = KEYS[i + 1], t = THREE.MathUtils.clamp((h - a[0]) / (b[0] - a[0]), 0, 1);
  const col = (k) => ca.set(a[k]).lerp(cb.set(b[k]), t).clone();
  return { top: col(1), hor: col(2), sun: col(3), sunI: a[4] + (b[4] - a[4]) * t, hs: col(5), hg: col(6), elev: a[7] + (b[7] - a[7]) * t };
}

export const WEATHER = {
  clear:    { label: 'Fall · clear', cloud: 0, snow: 0, wet: 0, fog: 1.0, sun: 1.0 },
  overcast: { label: 'Fall · overcast', cloud: 0.8, snow: 0, wet: 0, fog: 0.7, sun: 0.35 },
  rain:     { label: 'Rain', cloud: 1.0, snow: 0, wet: 1, fog: 0.45, sun: 0.18 },
  snow:     { label: 'Snow', cloud: 0.9, snow: 1, wet: 0, fog: 0.4, sun: 0.3 },
};

// Compute the full lighting state for an hour + weather.
export function lightState(hour, wKey) {
  const k = lerpKey(hour), w = WEATHER[wKey];
  const grey = new THREE.Color(wKey === 'snow' ? '#c9ced8' : wKey === 'rain' ? '#7d838c' : '#a9adb2');
  const dayness = THREE.MathUtils.clamp((k.elev + 6) / 20, 0, 1);
  grey.multiplyScalar(0.25 + 0.75 * dayness);
  k.top.lerp(grey, w.cloud * 0.85); k.hor.lerp(grey.clone().multiplyScalar(1.08), w.cloud * 0.8);
  k.hs.lerp(grey, w.cloud * 0.5);
  const hemiI = 1.1 + w.cloud * 0.9 * dayness + (1 - dayness) * 2.6;
  // azimuth: east (+x) at 6h, due south (+z) at noon, west (-x) at 18h
  const t = (hour - 6) / 12 * Math.PI, el = THREE.MathUtils.degToRad(Math.max(k.elev, 3));
  const dir = new THREE.Vector3(Math.cos(el) * Math.cos(t), Math.sin(el), Math.cos(el) * Math.sin(t)).normalize();
  const moon = THREE.MathUtils.clamp(-k.elev / 8, 0, 1);  // after dusk a cool moon takes over the key light
  if (moon > 0) { dir.lerp(new THREE.Vector3(-0.35, 0.8, 0.45).normalize(), moon).normalize(); k.sun.lerp(new THREE.Color('#9fb0dd'), moon); k.sunI = Math.max(k.sunI, 1.4 * moon); }
  const sunI = k.sunI * (moon > 0 ? Math.max(w.sun, 0.6) : w.sun);
  const fogFar = (wKey === 'clear' ? 1700 : wKey === 'overcast' ? 1100 : wKey === 'rain' ? 520 : 420);
  return { ...k, sunI, hemiI, dir, night: 1 - dayness, fogNear: 40, fogFar, cloud: w.cloud };
}

// Patch a Lambert/Phong material: snow on up-facing surfaces, wet darkening, optional procedural facades.
export function patch(mat, { facade = false, snowAmt = 1, leaf = false } = {}) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWP; varying vec3 vWN;
        ${facade ? 'attribute vec2 aFac; attribute vec4 aParam; varying vec2 vFac; varying vec4 vParam;' : ''}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vec4 wp4 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp4 = instanceMatrix * wp4;
        #endif
        wp4 = modelMatrix * wp4; vWP = wp4.xyz;
        vec3 wn = objectNormal;
        #ifdef USE_INSTANCING
          wn = mat3(instanceMatrix) * wn;
        #endif
        vWN = normalize(mat3(modelMatrix) * wn);
        ${facade ? 'vFac = aFac; vParam = aParam;' : ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime, uSnow, uWet, uNight; uniform vec3 uHorizon, uGlass, uSnowCol;
        varying vec3 vWP; varying vec3 vWN;
        ${facade ? 'varying vec2 vFac; varying vec4 vParam;' : ''}
        float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
        float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+1.0),f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 winGlow = vec3(0.0);
        ${facade ? `
        if (vParam.y > 0.0) {
          float fh = vParam.x, sp = vParam.z, H = vParam.w, u = vFac.x, v = vFac.y;
          float trim = step(H - 0.9, v) + step(v, 0.7);
          float fv = fract(v / fh), cu = fract(u / sp), cell = floor(u / sp) + floor(v / fh) * 37.0;
          float ww = mix(0.32, 0.86, vParam.y), wh = mix(0.42, 0.74, vParam.y);
          float win = step(0.5 - ww*0.5, cu) * step(cu, 0.5 + ww*0.5) * step(0.24, fv) * step(fv, 0.24 + wh);
          win *= step(1.3, v) * step(v, H - 1.2) * (1.0 - trim);
          float sill = step(0.5 - ww*0.5 - 0.04, cu) * step(cu, 0.5 + ww*0.5 + 0.04) * step(0.19, fv) * step(fv, 0.24) * step(1.3, v);
          vec3 glass = mix(uGlass, uHorizon, 0.18 + 0.25 * h21(vec2(cell, 3.1)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.8, 0.7), clamp(trim, 0.0, 1.0) * 0.75);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.82, 0.72), sill * 0.8);
          diffuseColor.rgb = mix(diffuseColor.rgb, glass, win);
          float lit = step(0.42, h21(vec2(cell, 9.7)));
          winGlow = win * lit * uNight * vec3(1.0, 0.6, 0.28) * 0.32;
        }` : ''}
        ${leaf ? 'diffuseColor.rgb *= 0.85 + 0.3 * vn(vWP.xz * 0.6 + vWP.y);' : ''}
        float upF = smoothstep(0.35, 0.85, vWN.y);
        float sn = uSnow * ${snowAmt.toFixed(2)} * upF * smoothstep(0.25, 0.55, vn(vWP.xz * 0.35) * 0.6 + 0.4 * upF);
        diffuseColor.rgb = mix(diffuseColor.rgb, uSnowCol, clamp(sn, 0.0, 1.0));
        diffuseColor.rgb *= 1.0 - 0.28 * uWet * (1.0 - sn);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += winGlow;`);
  };
  mat.customProgramCacheKey = () => `p${facade}${snowAmt}${leaf}`;
  return mat;
}

// Accumulates many small geometries into one draw call with colour + facade attributes.
export class Batch {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.fac = []; this.par = []; }
  add(geo, color, matrix, param = null) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (matrix) g.applyMatrix4(matrix);
    if (!g.attributes.normal) g.computeVertexNormals();
    const p = g.attributes.position.array, n = g.attributes.normal.array, c = new THREE.Color(color);
    for (let i = 0; i < p.length; i += 3) {
      this.pos.push(p[i], p[i + 1], p[i + 2]); this.nor.push(n[i], n[i + 1], n[i + 2]);
      this.col.push(c.r, c.g, c.b); this.fac.push(0, 0);
      if (param) this.par.push(...param); else this.par.push(0, 0, 0, 0);
    }
    if (g !== geo) g.dispose();
    return this;
  }
  // raw triangles (for extruded walls with facade coordinates)
  tri(p, n, color, fac, param) {
    const c = new THREE.Color(color);
    for (let i = 0; i < p.length / 3; i++) { this.col.push(c.r, c.g, c.b); this.par.push(...param); }
    this.pos.push(...p); this.nor.push(...n); this.fac.push(...fac);
  }
  get count() { return this.pos.length / 3; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aFac', new THREE.Float32BufferAttribute(this.fac, 2));
    g.setAttribute('aParam', new THREE.Float32BufferAttribute(this.par, 4));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

export const M = new THREE.Matrix4();
export function mat(x, y, z, ry = 0, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
}
