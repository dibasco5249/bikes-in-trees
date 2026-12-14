import * as THREE from 'three';
import { loadWorld, inside } from './geo.js';
import { U, lightState, WEATHER, PAL } from './look.js';
import { makeGround, paintGround, heightAt } from './ground.js';
import { buildBuildings } from './buildings.js';
import { placeTrees, buildTrees, PointHash } from './trees.js';
import { buildBikes } from './bikes.js';
import { makeSky, makeWeatherFX } from './sky.js';
import { Player, LOOKS, saveLook } from './player.js';
import { buildProps } from './props.js';

const $ = (id) => document.getElementById(id);
const status = (t, p) => { $('loadText').textContent = t; if (p != null) $('loadBar').style.width = Math.round(p * 100) + '%'; };
const frame = () => new Promise(r => setTimeout(r, 0));
const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (touch) document.body.classList.add('touch');

const DEF = { weather: 'clear', hour: 15.5, pass: false, quality: 'auto', sens: 1, invert: false };
let S; try { S = { ...DEF, ...JSON.parse(localStorage.getItem('bit-settings') || '{}') }; } catch (e) { S = { ...DEF }; }
const saveS = () => { try { localStorage.setItem('bit-settings', JSON.stringify(S)); } catch (e) {} };
const params = new URLSearchParams(location.search);
if (params.get('weather')) S.weather = params.get('weather');
if (params.get('hour')) S.hour = +params.get('hour');
const lock = (el) => { try { const r = el.requestPointerLock?.(); r?.catch?.(() => {}); } catch (e) {} };
const preset = () => S.quality !== 'auto' ? S.quality : (touch ? 'medium' : 'high');

async function boot() {
  status('Reading the campus map…', 0.05);
  const world = await loadWorld(p => status('Reading the campus map…', 0.05 + p * 0.3));
  await frame();
  const Q = preset();

  const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: Q !== 'low', powerPreference: 'high-performance' });
  const maxPr = Q === 'high' ? Math.min(devicePixelRatio, 2) : Q === 'medium' ? Math.min(devicePixelRatio, 1.5) : 1;
  let pr = maxPr; renderer.setPixelRatio(pr);
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = Q !== 'low'; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); window.__fail('The graphics context was lost. Reload the page to keep exploring.'); });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.3, 6000);
  scene.fog = new THREE.Fog('#f1dfb8', 40, 1600);
  const sky = makeSky(); scene.add(sky);
  const sun = new THREE.DirectionalLight('#fff0d6', 2.6); sun.castShadow = Q !== 'low';
  const SH = Q === 'high' ? 70 : 55;
  sun.shadow.mapSize.set(Q === 'high' ? 2048 : 1024, Q === 'high' ? 2048 : 1024);
  Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 10, far: 700 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.06;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight('#a9c1e2', '#6b5838', 1.2); scene.add(hemi);

  status('Laying out lawns and paths…', 0.4); await frame();
  const groundSize = Q === 'high' ? 4096 : Q === 'medium' ? 3072 : 2048;
  let ground = makeGround(world, S.weather, groundSize); scene.add(ground);
  status('Raising the buildings…', 0.55); await frame();
  const B = buildBuildings(world, scene);
  status('Planting fall trees…', 0.7); await frame();
  const trees = placeTrees(world, B.grid, Q);
  const T = buildTrees(trees, scene, Q); T.setSeason(S.weather);
  const trunks = new PointHash(trees);
  status('Parking the bikes…', 0.82); await frame();
  const K = buildBikes(world, B.grid, trees, scene);
  const P = buildProps(world, B.grid, trunks, scene, Q);
  const fx = makeWeatherFX(scene);
  const player = new Player(world, B.grid, trunks, scene, K.geo);
  const bt = world.landmarks.belltower;
  // spawn south of the Bell Tower on open ground with a clear view of it
  const blocked = (x, z) => trunks.near(x, z, 5).length || B.grid.near(x, z, []).some(s => inside(x, z, s[4].ring) || Math.hypot((s[0] + s[2]) / 2 - x, (s[1] + s[3]) / 2 - z) < 6);
  let sp = [bt.x + 6, bt.z + 34];
  search: for (let r = 42; r < 110; r += 4) for (let k = 0; k < 16; k++) { const t = Math.PI / 2 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.2, x = bt.x + Math.cos(t) * r, z = bt.z + Math.sin(t) * r; if (!blocked(x, z)) { sp = [x, z]; break search; } }
  player.pos.set(sp[0], 0, sp[1]); player.face = Math.atan2(bt.x - player.pos.x, -(bt.z - player.pos.z));
  let yaw = player.face, pitch = 0.02;
  player.pose(0);

  status('Painting the map…', 0.9); await frame();
  const MAPN = 1024, mapCv = paintMinimap(world, MAPN);

  // ---------------- weather + light ----------------
  function applyWeather() {
    const w = S.weather;
    U.uSnow.value = w === 'snow' ? 1 : 0; U.uWet.value = w === 'rain' ? 1 : 0;
    scene.remove(ground); ground.traverse(o => { o.geometry?.dispose(); }); ground.userData.tex.dispose();
    ground = makeGround(world, w, groundSize); scene.add(ground);
    T.setSeason(w);
    document.querySelectorAll('#oWeather button').forEach(b => b.classList.toggle('on', b.dataset.k === w));
  }
  function applyLight() {
    const L = lightState(S.hour, S.weather);
    sky.material.uniforms.uTop.value.copy(L.top); sky.material.uniforms.uHor.value.copy(L.hor);
    sky.material.uniforms.uSunDir.value.copy(L.dir); sky.material.uniforms.uSunCol.value.copy(L.sun);
    sky.material.uniforms.uCloud.value = Math.max(0.12, L.cloud); sky.material.uniforms.uNight.value = L.night;
    sun.color.copy(L.sun); sun.intensity = L.sunI;
    hemi.color.copy(L.hs); hemi.groundColor.copy(L.hg); hemi.intensity = L.hemiI;
    scene.fog.color.copy(L.hor); scene.fog.near = L.fogNear; scene.fog.far = L.fogFar;
    U.uHorizon.value.copy(L.hor); U.uNight.value = THREE.MathUtils.smoothstep(L.night, 0.3, 0.9); P.setNight(U.uNight.value);
    renderer.toneMappingExposure = 1.0 + L.night * 0.35;
    return L;
  }
  let LS = applyLight();
  function placeSun() {
    const p = player.pos, d = LS.dir, texel = (2 * SH) / sun.shadow.mapSize.x;
    const tx = Math.round(p.x / texel) * texel, tz = Math.round(p.z / texel) * texel;
    sun.target.position.set(tx, 0, tz); sun.position.set(tx + d.x * 300, d.y * 300, tz + d.z * 300);
    sky.position.copy(camera.position);
  }

  // ---------------- input ----------------
  const keys = new Set(); let mdx = 0, mdy = 0, locked = false;
  addEventListener('keydown', e => {
    if (e.repeat) return; keys.add(e.code);
    if (state !== 'play') return;
    if (e.code === 'KeyE') act('E'); if (e.code === 'KeyT') act('T');
    if (e.code === 'KeyM') toggleMap();
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  const cv = renderer.domElement;
  cv.addEventListener('click', () => { if (state === 'play' && !touch && !locked) lock(cv); });
  document.addEventListener('pointerlockchange', () => { locked = document.pointerLockElement === cv; if (!locked && state === 'play' && !touch && !panelOpen()) pause(); });
  addEventListener('mousemove', e => { if (locked) { mdx += e.movementX; mdy += e.movementY; } });
  // touch: joystick + look drag
  const joy = { id: null, x: 0, y: 0 }, look = { id: null, x: 0, y: 0 };
  let runToggle = false;
  if (touch) {
    const jb = $('joy');
    jb.addEventListener('pointerdown', e => { joy.id = e.pointerId; jb.setPointerCapture(e.pointerId); joyMove(e); });
    jb.addEventListener('pointermove', e => { if (e.pointerId === joy.id) joyMove(e); });
    const jEnd = e => { if (e.pointerId === joy.id) { joy.id = null; joy.x = joy.y = 0; $('knob').style.transform = ''; } };
    jb.addEventListener('pointerup', jEnd); jb.addEventListener('pointercancel', jEnd);
    function joyMove(e) { const r = jb.getBoundingClientRect(), dx = (e.clientX - r.left - r.width / 2) / (r.width / 2), dy = (e.clientY - r.top - r.height / 2) / (r.height / 2); const l = Math.min(1, Math.hypot(dx, dy)) / (Math.hypot(dx, dy) || 1); joy.x = dx * l; joy.y = -dy * l; $('knob').style.transform = `translate(${joy.x * 40}px, ${-joy.y * 40}px)`; }
    cv.addEventListener('pointerdown', e => { if (look.id == null) { look.id = e.pointerId; look.x = e.clientX; look.y = e.clientY; } });
    addEventListener('pointermove', e => { if (e.pointerId === look.id) { mdx += (e.clientX - look.x) * 2.2; mdy += (e.clientY - look.y) * 2.2; look.x = e.clientX; look.y = e.clientY; } });
    const lEnd = e => { if (e.pointerId === look.id) look.id = null; };
    addEventListener('pointerup', lEnd); addEventListener('pointercancel', lEnd);
    $('tRun').onclick = () => { runToggle = !runToggle; $('tRun').classList.toggle('on', runToggle); };
    $('tAct').onclick = () => act(currentPrompt?.key);
  }
  function input() {
    let x = 0, y = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) y += 1; if (keys.has('KeyS') || keys.has('ArrowDown')) y -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1; if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
    x += joy.x; y += joy.y;
    return { x, y, sprint: keys.has('ShiftLeft') || keys.has('ShiftRight') || runToggle || Math.hypot(joy.x, joy.y) > 0.97 };
  }

  // ---------------- interactions ----------------
  let spotted = 0, hoisted = 0, currentPrompt = null, toastT = 0;
  const total = K.treeBikes.length;
  function toast(msg, s = 3) { $('toast').innerHTML = msg; $('toast').style.opacity = 1; toastT = s; }
  function nearestBike(r) {
    let best = null, bd = r;
    for (let i = 0; i < K.bikes.length; i++) { const b = K.bikes[i]; if (b.state !== 'rack') continue; const d = Math.hypot(b.x - player.pos.x, b.z - player.pos.z); if (d < bd) { bd = d; best = i; } }
    return best;
  }
  function nearestTree(r) { let best = null, bd = r; for (const t of trunks.near(player.pos.x, player.pos.z, r)) { if (t.sp === 4 || t.h < 7) continue; const d = Math.hypot(t.x - player.pos.x, t.z - player.pos.z); if (d < bd) { bd = d; best = t; } } return best; }
  function promptFor() {
    if (player.mode === 'bike') return { key: 'E', text: 'Get off the bike' };
    if (player.carry != null) { const t = nearestTree(5.5); return t ? { key: 'T', text: 'Hoist the bike into this tree', tree: t } : { key: 'T', text: 'Set the bike down' }; }
    const i = nearestBike(2.3); if (i == null) return null;
    const b = K.bikes[i];
    if (b.share) return { key: 'E', text: 'Ride share bike', i };
    if (!b.locked) return { key: 'T', text: 'Unlocked bike. Pick it up', i };
    return { key: '', text: 'This one has a U-lock on it', i };
  }
  function act(key) {
    const p = currentPrompt; if (!p || p.key !== key) return;
    if (key === 'E' && player.mode === 'bike') {
      const b = K.bikes[player.ride]; const fx = Math.sin(player.face), fz = -Math.cos(player.face);
      b.x = player.pos.x; b.z = player.pos.z; b.y = player.pos.y; b.ang = Math.atan2(fz, fx); b.state = 'rack'; K.refresh(player.ride);
      player.mode = 'walk'; player.ride = null; player.pos.x += Math.cos(player.face) * 0.9; player.pos.z += Math.sin(player.face) * 0.9; player.collide();
    } else if (key === 'E' && p.i != null) {
      const b = K.bikes[p.i]; b.state = 'ridden'; K.refresh(p.i); player.ride = p.i; player.mode = 'bike';
      player.pos.set(b.x, b.y, b.z); player.face = Math.atan2(Math.cos(b.ang), -Math.sin(b.ang)); player.vel.set(0, 0, 0); player.collide();
      if (!K.rode) { K.rode = true; toast('Share bike unlocked. <span class="dim">Hold Shift to pedal hard.</span>'); }
    } else if (key === 'T' && player.carry != null) {
      const b = K.bikes[player.carry];
      if (p.tree) {
        b.state = 'tree'; b.tree = p.tree; b.lift = 0; b.tilt = (Math.random() - 0.5) * 1.2; b.ang = Math.random() * 6.28; b.hoisting = true; b.spotted = true;
        hoisted++; toast(hoisted === 1 ? 'Up it goes. <b>A bike in a tree</b>, the West Lafayette way.' : `Another one up. <b>${hoisted}</b> hoisted.`);
      } else { const fx = Math.sin(player.face), fz = -Math.cos(player.face); b.state = 'rack'; b.x = player.pos.x + fx * 1.2; b.z = player.pos.z + fz * 1.2; b.y = heightAt(world, b.x, b.z); b.ang = Math.atan2(fz, fx) + Math.PI / 2; }
      K.refresh(player.carry); player.carry = null;
    } else if (key === 'T' && p.i != null) {
      player.carry = p.i; K.bikes[p.i].state = 'carried'; K.refresh(p.i);
    }
    updateCount();
  }
  function updateCount() { $('count').innerHTML = `Bikes spotted in trees <b>${spotted}</b><span class="dim"> / ${total}</span><br><span class="dim">Bikes you hoisted</span> <b>${hoisted}</b>`; }
  updateCount();

  // ---------------- place names ----------------
  const namedAreas = world.areas.filter(a => a.n);
  let placeT = 0, curPlace = '', lastLm = null, bannerT = 0;
  const near = [];
  function placeName() {
    const { x, z } = player.pos;
    let best = null, bd = 1e9;
    for (const L of Object.values(world.landmarks)) {
      const c = Math.cos(L.box.ang), s = Math.sin(L.box.ang), u = (x - L.x) * c + (z - L.z) * s, v = -(x - L.x) * s + (z - L.z) * c;
      const d = Math.max(Math.abs(u) - L.box.w / 2, Math.abs(v) - L.box.d / 2, 0);
      const reach = L.kind === 'stadium' ? 80 : L.kind.includes('fountain') ? 22 : L.kind === 'belltower' ? 26 : 16;
      if (d < reach && d < bd) { bd = d; best = L; }
    }
    if (best) return { name: best.name, lm: best.key };
    let bn = null;
    for (const s of B.grid.near(x, z, near)) if (s[4].name) { const [x1, z1, x2, z2] = s; const d = Math.hypot((x1 + x2) / 2 - x, (z1 + z2) / 2 - z); if (d < 18) { bn = s[4].name; break; } }
    if (bn) return { name: bn };
    for (const a of namedAreas) if (inside(x, z, a.ring)) return { name: a.n };
    return { name: 'West Lafayette campus' };
  }

  // ---------------- minimap ----------------
  const mini = $('mini'), mctx = mini.getContext('2d');
  const wb = world.bounds, mScale = MAPN / Math.max(wb.x1 - wb.x0, wb.z1 - wb.z0);
  function drawMini() {
    const W = mini.width, zoom = 1.1; // map px per metre on screen
    mctx.save(); mctx.clearRect(0, 0, W, W);
    mctx.beginPath(); mctx.arc(W / 2, W / 2, W / 2, 0, 6.283); mctx.clip();
    mctx.fillStyle = '#6f7b3b'; mctx.fillRect(0, 0, W, W);
    mctx.translate(W / 2, W / 2); mctx.rotate(-yaw); mctx.scale(zoom / mScale * (W / 180), zoom / mScale * (W / 180));
    mctx.drawImage(mapCv, -(player.pos.x - wb.x0) * mScale, -(player.pos.z - wb.z0) * mScale);
    mctx.restore();
    mctx.save(); mctx.translate(W / 2, W / 2);
    for (const b of K.treeBikes) if (b.spotted) { const dx = b.tree.x - player.pos.x, dz = b.tree.z - player.pos.z, c = Math.cos(-yaw), s = Math.sin(-yaw); const sx = (dx * c - dz * s) * zoom * W / 180, sy = (dx * s + dz * c) * zoom * W / 180; if (Math.hypot(sx, sy) < W / 2 - 8) { mctx.fillStyle = PAL.gold; mctx.beginPath(); mctx.arc(sx, sy, 6, 0, 6.283); mctx.fill(); } }
    mctx.rotate(player.face - yaw); mctx.fillStyle = '#fbf3e4'; mctx.strokeStyle = '#24160e'; mctx.lineWidth = 3;
    mctx.beginPath(); mctx.moveTo(0, -16); mctx.lineTo(11, 12); mctx.lineTo(0, 6); mctx.lineTo(-11, 12); mctx.closePath(); mctx.stroke(); mctx.fill();
    mctx.restore();
  }
  function toggleMap(force) {
    const el = $('map'), show = force ?? el.classList.contains('hide');
    el.classList.toggle('hide', !show);
    if (show) {
      if (locked) document.exitPointerLock();
      const c = $('bigmap'), g = c.getContext('2d'), k = c.width / MAPN; g.drawImage(mapCv, 0, 0, c.width, c.height * (mapCv.height / mapCv.width));
      g.font = '600 15px ' + getComputedStyle(document.body).fontFamily; g.textAlign = 'center';
      for (const L of Object.values(world.landmarks)) { const x = (L.x - wb.x0) * mScale * k, y = (L.z - wb.z0) * mScale * k; g.fillStyle = 'rgba(36,22,15,.75)'; const w = g.measureText(L.name).width + 12; g.fillRect(x - w / 2, y - 24, w, 20); g.fillStyle = '#fbf3e4'; g.fillText(L.name, x, y - 9); }
      for (const b of K.treeBikes) if (b.spotted) { g.fillStyle = PAL.gold; g.beginPath(); g.arc((b.tree.x - wb.x0) * mScale * k, (b.tree.z - wb.z0) * mScale * k, 7, 0, 6.283); g.fill(); }
      const px = (player.pos.x - wb.x0) * mScale * k, py = (player.pos.z - wb.z0) * mScale * k;
      g.fillStyle = '#fbf3e4'; g.strokeStyle = '#24160e'; g.lineWidth = 4; g.beginPath(); g.arc(px, py, 10, 0, 6.283); g.stroke(); g.fill();
    }
  }
  mini.addEventListener('click', () => toggleMap(true));
  $('bMapX').onclick = () => toggleMap(false);

  // ---------------- UI: title, settings, customize ----------------
  let state = 'title';
  const panelOpen = () => !$('pSettings').classList.contains('hide') || !$('pCustom').classList.contains('hide') || !$('map').classList.contains('hide');
  function showTitle(paused) { state = paused ? 'paused' : 'title'; $('title').classList.remove('hide'); $('hud').classList.add('hide'); $('touch').classList.add('hide'); $('bPlay').textContent = paused ? 'Resume' : 'Play'; }
  function pause() { showTitle(true); }
  function play() {
    state = 'play'; $('title').classList.add('hide'); $('hud').classList.remove('hide'); $('touch').classList.toggle('hide', !touch);
    closePanels(); if (!touch) lock(cv);
    if (!playedOnce) { playedOnce = true; yaw = player.face; toast(touch ? 'Drag to look. Find the bikes stuck in trees.' : 'Click to look around. Find the bikes stuck in trees.', 5); }
  }
  let playedOnce = false;
  function closePanels() { $('pSettings').classList.add('hide'); $('pCustom').classList.add('hide'); custom = false; }
  $('bPlay').onclick = play;
  $('bSettings').onclick = () => { closePanels(); $('pSettings').classList.remove('hide'); };
  $('gear').onclick = () => { if (locked) document.exitPointerLock(); $('pSettings').classList.remove('hide'); };
  $('bCloseS').onclick = () => { $('pSettings').classList.add('hide'); if (state === 'play' && !touch) lock(cv); };
  for (const [k, w] of Object.entries(WEATHER)) { const b = document.createElement('button'); b.textContent = w.label; b.dataset.k = k; b.onclick = () => { S.weather = k; saveS(); applyWeather(); LS = applyLight(); }; $('oWeather').appendChild(b); }
  for (const q of ['auto', 'low', 'medium', 'high']) { const b = document.createElement('button'); b.textContent = q[0].toUpperCase() + q.slice(1); b.classList.toggle('on', S.quality === q); b.onclick = () => { S.quality = q; saveS(); document.querySelectorAll('#oQuality button').forEach(x => x.classList.toggle('on', x === b)); toast('Quality saved. Tree count and shadows change on the next load.'); }; $('oQuality').appendChild(b); }
  const fmtH = h => { const H = Math.floor(h), m = Math.round((h - H) * 60); return `${((H + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${H < 12 || H === 24 ? 'am' : 'pm'}`; };
  $('iHour').value = S.hour; $('hourTxt').textContent = fmtH(S.hour);
  $('iHour').oninput = e => { S.hour = +e.target.value; $('hourTxt').textContent = fmtH(S.hour); LS = applyLight(); saveS(); };
  $('bPass').classList.toggle('on', S.pass); $('bPass').onclick = () => { S.pass = !S.pass; $('bPass').classList.toggle('on', S.pass); saveS(); };
  $('iSens').value = S.sens; $('iSens').oninput = e => { S.sens = +e.target.value; saveS(); };
  $('bInvert').classList.toggle('on', S.invert); $('bInvert').onclick = () => { S.invert = !S.invert; $('bInvert').classList.toggle('on', S.invert); saveS(); };
  let custom = false;
  $('bCustom').onclick = () => { closePanels(); custom = true; buildCustom(); $('pCustom').classList.remove('hide'); };
  $('bCloseC').onclick = () => { closePanels(); };
  function buildCustom() {
    const rows = $('custRows'); rows.innerHTML = '';
    const names = { skin: 'Skin', hair: 'Hair', top: 'Jacket', pants: 'Pants', hat: 'Hat' };
    for (const k of Object.keys(LOOKS)) {
      const row = document.createElement('div'); row.className = 'row'; row.innerHTML = `<label>${names[k]}</label><div class="opts"></div>`;
      LOOKS[k].forEach((v, i) => {
        const b = document.createElement('button');
        if (k === 'hat') { b.textContent = v === 'none' ? 'None' : 'Beanie'; b.classList.toggle('on', player.look[k] === i); }
        else { b.className = 'sw' + (player.look[k] === i ? ' on' : ''); b.style.background = v; b.setAttribute('aria-label', v); }
        b.onclick = () => { player.look[k] = i; player.setLook(player.look); saveLook(player.look); buildCustom(); };
        row.querySelector('.opts').appendChild(b);
      });
      rows.appendChild(row);
    }
  }
  if (world.placeholder) $('phChip').classList.remove('hide');

  // ---------------- title flyover ----------------
  const tour = ['belltower', 'hovde', 'engfountain', 'pmu', 'armstrong', 'mackey', 'rossade', 'elliott', 'walc', 'uhall'].map(k => world.landmarks[k]).filter(Boolean);
  function flyover(t, cam) {
    const seg = 10, i = Math.floor(t / seg) % tour.length, f = (t % seg) / seg, L = tour[i];
    const size = Math.max(L.box.w, L.box.d, 20), r = L.kind === 'stadium' ? 230 : L.kind === 'belltower' ? 70 : size * 0.9 + 45;
    const a = L.box.ang + 0.6 + f * 0.9, h = L.kind === 'stadium' ? 90 : Math.max(18, (L.hb || L.h) * 0.9 + 10);
    cam.position.set(L.x + Math.cos(a) * r, h, L.z + Math.sin(a) * r);
    cam.lookAt(L.x, (L.kind === 'belltower' ? 26 : (L.hb || L.h) * 0.4), L.z);
    cam.fov = innerWidth < innerHeight ? 70 : 50; cam.updateProjectionMatrix();
  }
  function customCam(cam) {
    const fx = Math.sin(player.face), fz = -Math.cos(player.face);
    cam.position.set(player.pos.x + fx * 3.2 + Math.cos(player.face) * -0.0, player.pos.y + 1.5, player.pos.z + fz * 3.2);
    cam.lookAt(player.pos.x, player.pos.y + 1.1, player.pos.z); cam.fov = 45; cam.updateProjectionMatrix();
  }

  // ---------------- loop ----------------
  const clock = new THREE.Clock(); let t = 0, ema = 16, autoT = 0, spotT = 0;
  const camFwd = new THREE.Vector3();
  function tick(dt) {
    t += dt; U.uTime.value = t;
    if (S.pass) { S.hour += dt / 30; if (S.hour > 23) S.hour = 6; $('iHour').value = S.hour; $('hourTxt').textContent = fmtH(S.hour); LS = applyLight(); }
    if (state === 'play' && !panelOpen()) {
      const k = 0.0022 * S.sens; yaw += mdx * k; pitch += mdy * k * (S.invert ? -1 : 1); pitch = THREE.MathUtils.clamp(pitch, -0.35, 1.2);
      player.update(dt, input(), yaw);
    } else player.update(dt, { x: 0, y: 0 }, yaw);
    mdx = mdy = 0;
    // carried bike follows the player overhead
    if (player.carry != null) {
      const b = K.bikes[player.carry]; b.hold = new THREE.Matrix4().compose(new THREE.Vector3(player.pos.x, player.pos.y + 2.05, player.pos.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2 - player.face, Math.PI, 'YXZ')), new THREE.Vector3(1, 1, 1)); K.refresh(player.carry);
    }
    for (let i = 0; i < K.bikes.length; i++) { const b = K.bikes[i]; if (b.hoisting) { b.lift = Math.min(1, b.lift + dt / 1.3); if (b.lift >= 1) b.hoisting = false; K.refresh(i); } }
    if (state === 'play' || state === 'paused') { if (custom) customCam(camera); else player.camera(camera, yaw, pitch, dt, innerWidth / innerHeight); }
    else if (custom) customCam(camera); else flyover(t, camera);
    for (const a of B.anim) if (a.kind === 'jet') { a.mesh.scale.y = 1 + Math.sin(t * 7 + a.mesh.position.x) * 0.06; a.mesh.visible = S.weather !== 'snow' || true; }
    if (window.bit?.view) { const v = window.bit.view; camera.position.set(v[0], v[1], v[2]); camera.lookAt(v[3], v[4], v[5]); camera.fov = 50; camera.updateProjectionMatrix(); }
    placeSun();
    fx.update(t, camera.position, S.weather, pr * (innerHeight / 900));
    if (state === 'play') {
      currentPrompt = promptFor();
      const pe = $('prompt');
      if (currentPrompt) { pe.classList.remove('hide'); pe.innerHTML = (currentPrompt.key && !touch ? `<kbd>${currentPrompt.key}</kbd>` : '') + currentPrompt.text; } else pe.classList.add('hide');
      if (touch) { const ta = $('tAct'); ta.classList.toggle('hide', !currentPrompt?.key); if (currentPrompt?.key) ta.textContent = currentPrompt.key === 'E' ? (player.mode === 'bike' ? 'Get off' : 'Ride') : player.carry != null ? (currentPrompt.tree ? 'Hoist' : 'Drop') : 'Pick up'; }
      placeT -= dt;
      if (placeT <= 0) {
        placeT = 0.25; const P = placeName();
        if (P.name !== curPlace) { curPlace = P.name; $('place').innerHTML = `${P.name}<small class="dim">${WEATHER[S.weather].label} · ${fmtH(S.hour)}</small>`; }
        if (P.lm && P.lm !== lastLm) { lastLm = P.lm; $('banner').querySelector('.n').textContent = P.name; $('banner').style.opacity = 1; bannerT = 3.2; }
        if (!P.lm) lastLm = null;
      }
      spotT -= dt;
      if (spotT <= 0) {
        spotT = 0.25; camera.getWorldDirection(camFwd);
        for (const b of K.treeBikes) {
          if (b.spotted) continue;
          const t2 = b.tree, dx = t2.x - camera.position.x, dy = t2.y + t2.h * 0.5 - camera.position.y, dz = t2.z - camera.position.z, d = Math.hypot(dx, dy, dz);
          if (d < 38 && (dx * camFwd.x + dy * camFwd.y + dz * camFwd.z) / d > 0.86) { b.spotted = true; spotted++; updateCount(); toast(spotted === total ? `<b>All ${total} found.</b> Every bike in every tree. Legend.` : `Spotted a bike up in a tree! <b>${spotted}</b> / ${total}`); }
        }
      }
      drawMini();
    }
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').style.opacity = 0; }
    if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) $('banner').style.opacity = 0; }
    renderer.render(scene, camera);
  }
  function loop() {
    if (window.bit?.frozen) { clock.getDelta(); requestAnimationFrame(loop); return; }
    const dt = Math.min(clock.getDelta(), 0.1);
    const t0 = performance.now(); tick(dt); ema += (performance.now() - t0 + dt * 1000 * 0 - ema) * 0.05;
    // Auto quality: steer resolution from real frame time
    if (S.quality === 'auto') { autoT += dt; if (autoT > 2) { autoT = 0; const ft = dt * 1000; if (ft > 21 && pr > 0.6) setPr(pr - 0.15); else if (ft < 13 && pr < maxPr) setPr(Math.min(maxPr, pr + 0.1)); } }
    requestAnimationFrame(loop);
  }
  function setPr(p) { pr = p; renderer.setPixelRatio(pr); renderer.setSize(innerWidth, innerHeight, false); }
  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

  applyWeather(); LS = applyLight();
  // ---------------- debug handles (for screenshots and benchmarks) ----------------
  window.bit = {
    world, player, K, trees, renderer, scene, camera, S, U, LS: () => LS,
    play, goto(x, z, y = yaw, p = pitch) { player.pos.set(x, heightAt(world, x, z), z); yaw = y; pitch = p; player.collide(); },
    weather(w) { S.weather = w; applyWeather(); LS = applyLight(); }, hour(h) { S.hour = h; LS = applyLight(); },
    step(n = 1, dt = 1 / 60) { for (let i = 0; i < n; i++) tick(dt); renderer.getContext().finish(); },
    bench(n = 30) { const gl = renderer.getContext(); tick(1 / 60); gl.finish(); const t0 = performance.now(); for (let i = 0; i < n; i++) tick(1 / 60); gl.finish(); const ms = (performance.now() - t0) / n; return { ms: +ms.toFixed(2), calls: renderer.info.render.calls, tris: renderer.info.render.triangles }; },
    snap() { tick(1 / 60); return renderer.domElement.toDataURL('image/jpeg', 0.85); },
    look(key, dist = 1, h = 0.6, a = 0.8) { const L = world.landmarks[key]; const r = (Math.max(L.box.w, L.box.d, 25) * 1.1 + 30) * dist; player.pos.set(L.x + Math.cos(a) * r * 0.6, 0, L.z + Math.sin(a) * r * 0.6); window.bit.view = [L.x + Math.cos(a) * r, r * h, L.z + Math.sin(a) * r, L.x, (L.hb || L.h) * 0.35, L.z]; return { x: L.x, z: L.z, src: L.src }; }, state: () => state, ride() { const i = nearestBike(1e9); currentPrompt = { key: 'E', i }; player.pos.set(K.bikes[i].x, 0, K.bikes[i].z); act('E'); },
  };
  status('Ready', 1);
  await frame();
  window.__booted = true; $('load').classList.add('hide'); showTitle(false);
  if (params.has('play')) play();
  requestAnimationFrame(loop);
}

function paintMinimap(world, N) {
  const { canvas: g0 } = paintGround(world, 'clear', N);
  const cv = document.createElement('canvas'); cv.width = g0.width; cv.height = g0.height;
  const g = cv.getContext('2d'); g.drawImage(g0, 0, 0);
  const b = world.bounds, s = N / Math.max(b.x1 - b.x0, b.z1 - b.z0);
  for (const bd of world.buildings) {
    g.fillStyle = bd.lm ? '#c9a15b' : '#7d3b28'; g.strokeStyle = 'rgba(30,18,12,.5)'; g.lineWidth = 1;
    g.beginPath(); bd.ring.forEach(([x, z], i) => i ? g.lineTo((x - b.x0) * s, (z - b.z0) * s) : g.moveTo((x - b.x0) * s, (z - b.z0) * s)); g.closePath(); g.fill(); g.stroke();
  }
  for (const L of Object.values(world.landmarks)) if (!L.bIdx.length) { g.fillStyle = '#c9a15b'; g.beginPath(); g.arc((L.x - b.x0) * s, (L.z - b.z0) * s, Math.max(3, Math.max(L.box.w, L.box.d) / 2 * s), 0, 6.283); g.fill(); }
  return cv;
}

boot().catch(e => { console.error(e); window.__fail('Something broke while building the campus: ' + e.message); });
