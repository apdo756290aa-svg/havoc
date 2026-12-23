/* HAVOC — camera laser-tag. Part 1: engine, world, weapons, audio, camera feed. */
(function () {
'use strict';

var D = Math.PI / 180, TAU = Math.PI * 2;
var $ = function (id) { return document.getElementById(id); };
var glHost = $('gl'), video = $('cam'), bgEl = $('bg'), app = $('app');
var NATIVE = window.Android || null;
var PERF = { level: 'med' };
var PERF_CFG = {
  low:  { w: 640,  h: 480,  pr: 0.75, parts: 0.35, radar: false },
  med:  { w: 1280, h: 720,  pr: 1.0,  parts: 0.7,  radar: true },
  high: { w: 1920, h: 1080, pr: 1.5,  parts: 1.0,  radar: true }
};
function perf() { return PERF_CFG[PERF.level] || PERF_CFG.med; }

/* ---------------- renderer ---------------- */
var renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, powerPreference: 'high-performance' });
renderer.setClearColor(0x000000, 0);
var DPR = Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(Math.min(DPR, perf().pr));
glHost.appendChild(renderer.domElement);

var scene = new THREE.Scene();
var camera = new THREE.PerspectiveCamera(66, 1, 0.04, 140);
camera.rotation.order = 'YXZ';
scene.add(camera);

var V3 = THREE.Vector3;

function resize() {
  var w = app.clientWidth || window.innerWidth, h = app.clientHeight || window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = 66;
  camera.updateProjectionMatrix();
  layoutGun();
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', function () { setTimeout(resize, 220); });

/* ---------------- shared glow texture ---------------- */
var glowTex = (function () {
  var c = document.createElement('canvas'); c.width = c.height = 64;
  var g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  gr.addColorStop(0.6, 'rgba(255,255,255,0.16)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  var t = new THREE.CanvasTexture(c);
  return t;
})();

function glow(color, size, opacity) {
  var m = new THREE.SpriteMaterial({ map: glowTex, color: color, transparent: true,
    opacity: opacity === undefined ? 0.9 : opacity, blending: THREE.AdditiveBlending, depthWrite: false });
  var s = new THREE.Sprite(m);
  s.scale.set(size, size, 1);
  return s;
}

/* ---------------- audio (all synthesized, no files) ---------------- */
var AC = null, master = null, ambientOn = false;
function audioInit() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
  var C = window.AudioContext || window.webkitAudioContext;
  if (!C) return;
  AC = new C();
  master = AC.createGain(); master.gain.value = 0.55; master.connect(AC.destination);
  ambient();
}
function now() { return AC.currentTime; }
function tone(f0, f1, dur, type, vol, delay) {
  if (!AC) return;
  var t = now() + (delay || 0);
  var o = AC.createOscillator(), g = AC.createGain();
  o.type = type || 'square';
  o.frequency.setValueAtTime(f0, t);
  if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol || 0.2, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, vol, fc, delay) {
  if (!AC) return;
  var t = now() + (delay || 0);
  var len = Math.max(1, Math.floor(AC.sampleRate * dur));
  var buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
  for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  var s = AC.createBufferSource(); s.buffer = buf;
  var f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = fc || 2200;
  var g = AC.createGain(); g.gain.value = vol || 0.2;
  s.connect(f); f.connect(g); g.connect(master); s.start(t);
}
function ambient() {
  if (!AC || ambientOn) return; ambientOn = true;
  var o1 = AC.createOscillator(), o2 = AC.createOscillator(), g = AC.createGain();
  o1.type = 'sine'; o1.frequency.value = 54; o2.type = 'sine'; o2.frequency.value = 81.5;
  g.gain.value = 0.035;
  var lfo = AC.createOscillator(), lg = AC.createGain();
  lfo.frequency.value = 0.07; lg.gain.value = 0.018;
  lfo.connect(lg); lg.connect(g.gain);
  o1.connect(g); o2.connect(g); g.connect(master);
  o1.start(); o2.start(); lfo.start();
}
var SFX = {
  shoot: function () { tone(1200, 260, 0.1, 'square', 0.16); noise(0.06, 0.1, 3600); },
  empty: function () { tone(180, 120, 0.05, 'square', 0.1); },
  hit: function () { tone(1500, 900, 0.05, 'triangle', 0.16); },
  kill: function () { tone(420, 70, 0.28, 'sawtooth', 0.18); noise(0.24, 0.16, 1200); },
  hurt: function () { tone(220, 90, 0.3, 'square', 0.2); noise(0.2, 0.18, 700); },
  charge: function () { tone(320, 980, 1.3, 'sine', 0.1); },
  wave: function () { tone(520, 520, 0.14, 'triangle', 0.16); tone(780, 780, 0.18, 'triangle', 0.16, 0.16); },
  shield: function () { tone(300, 900, 0.3, 'sine', 0.14); },
  block: function () { tone(900, 300, 0.16, 'triangle', 0.18); noise(0.12, 0.12, 2600); },
  over: function () { tone(340, 60, 0.9, 'sawtooth', 0.2); }
};

/* ---------------- weapon skins (all original, built from primitives) ---------------- */
var WEAPONS = [
  { id: 'pistol', name: 'مسدس',  color: 0x00e5ff, dmg: 30, rate: 0.24, mag: 12, reload: 1.25, auto: false, spread: 0.004 },
  { id: 'rifle',  name: 'بندقية', color: 0x5cff9a, dmg: 21, rate: 0.105, mag: 30, reload: 1.9, auto: true,  spread: 0.012 },
  { id: 'sniper', name: 'قناصة', color: 0xff2fa8, dmg: 90, rate: 0.95, mag: 5,  reload: 2.4, auto: false, spread: 0.001 }
];
var SKINS = WEAPONS;
var gunRoot = new THREE.Group();
camera.add(gunRoot);
var gunModels = [], muzzleFlash = null, customGun = null;

function mat(c, op) {
  return new THREE.MeshBasicMaterial({ color: c, transparent: op !== undefined, opacity: op === undefined ? 1 : op });
}
function box(w, h, d, c, x, y, z, rx, ry, rz) {
  var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c));
  m.position.set(x || 0, y || 0, z || 0);
  if (rx) m.rotation.x = rx; if (ry) m.rotation.y = ry; if (rz) m.rotation.z = rz;
  return m;
}
function cyl(r1, r2, h, c, seg) {
  return new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg || 8), mat(c));
}
var METAL = 0x46525f, DARK = 0x232b36, GRIP = 0x171e27;

/* pistol: slide, short barrel, grip, trigger guard, sights */
function buildPistol(col) {
  var g = new THREE.Group();
  g.add(box(0.030, 0.030, 0.135, METAL, 0, 0.012, -0.02));
  g.add(box(0.028, 0.014, 0.128, DARK, 0, -0.008, -0.02));
  var bar = cyl(0.0065, 0.0065, 0.05, DARK, 8); bar.rotation.x = Math.PI / 2; bar.position.set(0, 0.012, -0.10); g.add(bar);
  var grip = box(0.026, 0.062, 0.032, GRIP, 0, -0.042, 0.028, 0.22); g.add(grip);
  g.add(box(0.008, 0.006, 0.02, METAL, 0, -0.012, -0.004));
  var guard = new THREE.Mesh(new THREE.TorusGeometry(0.013, 0.0025, 4, 8, Math.PI), mat(METAL));
  guard.rotation.y = Math.PI / 2; guard.position.set(0, -0.014, -0.005); g.add(guard);
  g.add(box(0.003, 0.004, 0.006, col, 0, 0.030, -0.075));
  g.add(box(0.003, 0.004, 0.006, col, 0, 0.030, 0.030));
  g.add(box(0.002, 0.002, 0.05, col, 0.0155, 0.012, -0.03));
  g.add(glow(col, 0.05, 0.5)).position.set(0, 0.012, -0.115);
  return g;
}
/* rifle: receiver, long barrel, handguard, magazine, stock, optic rail */
function buildRifle(col) {
  var g = new THREE.Group();
  g.add(box(0.034, 0.036, 0.16, METAL, 0, 0.004, 0.0));
  g.add(box(0.028, 0.026, 0.11, DARK, 0, 0.002, -0.115));
  var bar = cyl(0.0062, 0.0062, 0.11, DARK, 8); bar.rotation.x = Math.PI / 2; bar.position.set(0, 0.006, -0.20); g.add(bar);
  var mag = box(0.024, 0.075, 0.035, GRIP, 0, -0.048, -0.012, -0.18); g.add(mag);
  g.add(box(0.024, 0.05, 0.03, GRIP, 0, -0.035, 0.05, 0.25));
  g.add(box(0.030, 0.032, 0.085, METAL, 0, 0.004, 0.10));
  g.add(box(0.020, 0.014, 0.04, DARK, 0, 0.026, -0.02));
  g.add(box(0.003, 0.003, 0.10, col, 0.018, 0.012, -0.10));
  g.add(box(0.003, 0.003, 0.10, col, -0.018, 0.012, -0.10));
  g.add(glow(col, 0.055, 0.5)).position.set(0, 0.006, -0.255);
  return g;
}
/* sniper: long barrel, big scope, cheek rest, bipod */
function buildSniper(col) {
  var g = new THREE.Group();
  g.add(box(0.030, 0.032, 0.20, METAL, 0, 0.0, 0.02));
  var bar = cyl(0.0055, 0.0055, 0.20, DARK, 8); bar.rotation.x = Math.PI / 2; bar.position.set(0, 0.004, -0.20); g.add(bar);
  var brake = cyl(0.010, 0.010, 0.03, METAL, 8); brake.rotation.x = Math.PI / 2; brake.position.set(0, 0.004, -0.31); g.add(brake);
  var scope = cyl(0.0135, 0.0135, 0.10, DARK, 10); scope.rotation.x = Math.PI / 2; scope.position.set(0, 0.036, -0.02); g.add(scope);
  var lens = cyl(0.012, 0.012, 0.004, col, 10); lens.rotation.x = Math.PI / 2; lens.position.set(0, 0.036, -0.072); g.add(lens);
  g.add(box(0.006, 0.014, 0.02, METAL, 0, 0.024, -0.05));
  g.add(box(0.006, 0.014, 0.02, METAL, 0, 0.024, 0.02));
  g.add(box(0.024, 0.058, 0.032, GRIP, 0, -0.046, 0.05, 0.22));
  g.add(box(0.028, 0.030, 0.10, METAL, 0, -0.004, 0.15));
  g.add(box(0.004, 0.004, 0.09, col, 0.014, 0.004, -0.16));
  g.add(box(0.003, 0.030, 0.003, DARK, 0.012, -0.020, -0.24, 0, 0, 0.5));
  g.add(box(0.003, 0.030, 0.003, DARK, -0.012, -0.020, -0.24, 0, 0, -0.5));
  g.add(glow(col, 0.07, 0.5)).position.set(0, 0.004, -0.325);
  return g;
}

for (var si = 0; si < WEAPONS.length; si++) {
  var w = WEAPONS[si], gm;
  if (w.id === 'pistol') gm = buildPistol(w.color);
  else if (w.id === 'rifle') gm = buildRifle(w.color);
  else gm = buildSniper(w.color);
  gm.visible = si === 0;
  gunRoot.add(gm);
  gunModels.push(gm);
}
muzzleFlash = glow(0xffffff, 0.035, 0);
muzzleFlash.position.z = -0.12;
gunRoot.add(muzzleFlash);

function layoutGun() {
  var halfH = Math.tan(camera.fov * D / 2);
  var z = -0.42, az = -z;
  var x = halfH * az * camera.aspect * 0.50;
  var y = -halfH * az * 0.54;
  gunRoot.position.set(x, y, z);
  gunRoot.rotation.set(0.04, 0.16, 0.04);
  gunRoot.scale.setScalar(0.56);
}

/* custom uploaded weapon image as a billboard */
function setCustomGun(dataUrl) {
  if (customGun) { gunRoot.remove(customGun); customGun.material.map.dispose(); customGun.material.dispose(); customGun = null; }
  if (!dataUrl) return;
  var img = new Image();
  img.onload = function () {
    var tex = new THREE.Texture(img); tex.needsUpdate = true;
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
    var halfH = Math.tan(camera.fov * D / 2) * 0.42;
    var maxW = halfH * camera.aspect * 1.15, maxH = halfH * 0.95;
    var ar = img.width / img.height, w = maxW, h = w / ar;
    if (h > maxH) { h = maxH; w = h * ar; }
    sp.scale.set(w, h, 1);
    sp.position.set(halfH * camera.aspect * 0.32, -halfH * 0.62, -0.42);
    sp.renderOrder = 5;
    gunRoot.add(sp); customGun = sp;
    sp.userData.baseY = sp.position.y;
  };
  img.src = dataUrl;
}

/* ---------------- camera feed ---------------- */
var camOK = false;
function startFeed() {
  if (NATIVE && NATIVE.cameraOk && !NATIVE.cameraOk()) {
    noCam('لازم تسمح بالكاميرا للتطبيق من إعدادات الموبايل');
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { noCam('المتصفح مش بيسمح بالكاميرا'); return; }
  var C = perf();
  var tries = [
    { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: C.w }, height: { ideal: C.h }, frameRate: { ideal: 30 } } },
    { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: Math.round(C.w * 0.75) }, height: { ideal: Math.round(C.h * 0.75) } } },
    { audio: false, video: { facingMode: { ideal: 'environment' } } }
  ];
  function attempt(i) {
    if (i >= tries.length) { noCam('مفيش إذن كاميرا — العب بالخلفية العادية'); return; }
    navigator.mediaDevices.getUserMedia(tries[i]).then(function (st) {
      video.srcObject = st;
      video.play().catch(function () {});
      camOK = true;
      bgEl.classList.remove('on');
      var tr = st.getVideoTracks && st.getVideoTracks()[0];
      if (tr && tr.applyConstraints) {
        tr.applyConstraints({ width: { ideal: C.w }, height: { ideal: C.h } }).catch(function () {});
      }
    }).catch(function () { attempt(i + 1); });
  }
  attempt(0);
}
function noCam(msg) {
  camOK = false;
  video.classList.add('hide');
  bgEl.classList.add('on');
  var n = $('camnote'); n.style.display = 'block'; n.textContent = msg || '';
}

/* ---------------- orientation (native sensor or JS fallback) ---------------- */
var ORI = { yaw: 0, pitch: 0, gyro: false, dragYaw: 0, dragPitch: 0, hasGyro: false };
function initOrientation() {
  if (NATIVE && NATIVE.hasGyro && NATIVE.hasGyro()) {
    ORI.hasGyro = true;
    return;
  }
  function onDev(e) {
    if (e.alpha === null && e.beta === null) return;
    var bearing = (e.webkitCompassHeading !== undefined && e.webkitCompassHeading !== null)
      ? e.webkitCompassHeading
      : (360 - (e.alpha || 0)) % 360;
    ORI.yaw = bearing * D;
    ORI.pitch = ((e.beta || 90) - 90) * D;
    ORI.hasGyro = true;
  }
  if (window.DeviceOrientationEvent) {
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      DeviceOrientationEvent.requestPermission().then(function (r) {
        if (r === 'granted') window.addEventListener('deviceorientation', onDev);
      }).catch(function () {});
    } else {
      window.addEventListener('deviceorientation', onDev);
    }
  }
}
function pollOrientation() {
  if (NATIVE && ORI.hasGyro && NATIVE.orientation) {
    try {
      var o = JSON.parse(NATIVE.orientation());
      if (o && o.ok) { ORI.yaw = o.b; ORI.pitch = o.p; }
    } catch (err) {}
  }
}

/* ---------------- game state ---------------- */
var S = {
  mode: 'menu', hp: 100, maxhp: 100, score: 0, wave: 0, kills: 0, shots: 0, hits: 0,
  energy: 100, shieldT: 0, shieldCd: 0, skin: 0, fireCd: 0, recoil: 0, t: 0,
  mag: 12, reloadT: 0,
  sinceHit: 99, shake: 0, spawnLeft: 0, spawnT: 0, waveT: 0, waveState: 'idle'
};

var enemies = [], bolts = [], parts = [], tracers = [], linePool = [], partPool = [];

/* ---------------- enemy models ---------------- */
var TYPES = {
  scout: { hp: 34,  r: 0.36, speed: 1.25, dmg: 9,  score: 100, col: 0xff3b6b, ring: 0xff7ba8 },
  heavy: { hp: 100, r: 0.55, speed: 0.70, dmg: 16, score: 260, col: 0xff9a3b, ring: 0xffd166 }
};
var octGeo = new THREE.OctahedronGeometry(1, 0);
var sphGeo = new THREE.SphereGeometry(1, 8, 6);
var ringGeo = new THREE.TorusGeometry(1, 0.055, 4, 14);
var boltGeo = new THREE.SphereGeometry(0.16, 6, 5);

function makeEnemy(type, bearing, dist) {
  var T = TYPES[type], g = new THREE.Group();
  var body = new THREE.Mesh(octGeo, new THREE.MeshBasicMaterial({ color: T.col }));
  body.scale.setScalar(T.r); g.add(body);
  var eye = new THREE.Mesh(sphGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
  eye.scale.setScalar(T.r * 0.34); eye.position.z = T.r * 0.82; g.add(eye);
  var ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: T.ring, transparent: true, opacity: 0.85 }));
  ring.scale.setScalar(T.r * 1.5); ring.rotation.x = Math.PI / 2.2; g.add(ring);
  var halo = glow(T.col, T.r * 2.3, 0.32); g.add(halo);
  scene.add(g);
  return {
    g: g, body: body, eye: eye, ring: ring, halo: halo, type: type, T: T,
    b: bearing, e: 0.05 + Math.random() * 0.12, d: dist, baseE: 0.05 + Math.random() * 0.12,
    hp: T.hp, maxhp: T.hp, state: 'approach', t: 0, phase: Math.random() * TAU,
    drift: (Math.random() < 0.5 ? -1 : 1) * (0.15 + Math.random() * 0.2)
  };
}
function polarPos(b, e, d, out) {
  out = out || new V3();
  out.set(Math.sin(b) * Math.cos(e) * d, Math.sin(e) * d, -Math.cos(b) * Math.cos(e) * d);
  return out;
}
function removeEnemy(en) {
  scene.remove(en.g);
  en.g.traverse(function (o) { if (o.material) o.material.dispose(); });
  var i = enemies.indexOf(en); if (i >= 0) enemies.splice(i, 1);
}

/* ---------------- particles / tracers ---------------- */
var partGeo = new THREE.BoxGeometry(0.055, 0.055, 0.055);
function burst(pos, color, n) {
  n = Math.max(2, Math.round(n * perf().parts));
  for (var i = 0; i < n; i++) {
    var m = new THREE.Mesh(partGeo, new THREE.MeshBasicMaterial({ color: color, transparent: true }));
    m.position.copy(pos);
    scene.add(m);
    parts.push({
      m: m, life: 0.55 + Math.random() * 0.35, t: 0,
      v: new V3((Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5)
    });
  }
}
function tracer(from, to, color) {
  var line = linePool.pop();
  if (!line) {
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    line = new THREE.Line(geo, new THREE.LineBasicMaterial({
      color: color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
    scene.add(line);
  }
  var p = line.geometry.attributes.position;
  p.array[0] = from.x; p.array[1] = from.y; p.array[2] = from.z;
  p.array[3] = to.x; p.array[4] = to.y; p.array[5] = to.z;
  p.needsUpdate = true;
  line.material.opacity = 0.95;
  line.visible = true;
  tracers.push({ l: line, t: 0, life: 0.09 });
}

/* ---------------- HUD helpers ---------------- */
var el = {
  hud: $('hud'), hpTxt: $('hpTxt'), hpFill: $('hpFill'), scoreTxt: $('scoreTxt'),
  waveTxt: $('waveTxt'), energyFill: $('energyFill'), wname: $('wname'), banner: $('banner'),
  feed: $('feed'), dmg: $('dmg'), warn: $('warn'), hit: $('hit'), cross: $('cross'),
  radar: $('radar'), fire: $('fire'), shield: $('shield'), skinbtn: $('skinbtn'),
  ammo: $('ammo'), energyWrap: $('energyWrap')
};
var lastHud = { hp: -1, score: -1, wave: -1, en: -1 };
function hudUpdate() {
  if (S.hp !== lastHud.hp) {
    lastHud.hp = S.hp;
    el.hpTxt.textContent = Math.max(0, Math.round(S.hp));
    el.hpFill.style.width = Math.max(0, S.hp / S.maxhp * 100) + '%';
    el.hpFill.classList.toggle('low', S.hp < 40);
  }
  if (S.score !== lastHud.score) { lastHud.score = S.score; el.scoreTxt.textContent = S.score; }
  if (S.wave !== lastHud.wave) { lastHud.wave = S.wave; el.waveTxt.textContent = S.wave; }
  var W = WEAPONS[S.skin] || WEAPONS[0];
  var en = S.reloadT > 0 ? -1 : S.mag;
  if (en !== lastHud.en) {
    lastHud.en = en;
    if (S.reloadT > 0) {
      el.energyFill.style.width = '0%';
      el.ammo.textContent = 'تعبئة';
      el.ammo.className = 'reload';
    } else {
      el.energyFill.style.width = Math.round(S.mag / W.mag * 100) + '%';
      el.ammo.textContent = S.mag + '/' + W.mag;
      el.ammo.className = S.mag <= Math.max(1, W.mag * 0.25) ? 'low' : '';
    }
  }
}
function banner(text, ms) {
  el.banner.textContent = text; el.banner.classList.add('on');
  clearTimeout(banner._t);
  banner._t = setTimeout(function () { el.banner.classList.remove('on'); }, ms || 1600);
}
function feed(text) {
  var d = document.createElement('div'); d.textContent = text;
  el.feed.appendChild(d);
  setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 2200);
  while (el.feed.children.length > 4) el.feed.removeChild(el.feed.firstChild);
}
var hitT = 0;
function hitmark(kill) {
  el.hit.classList.toggle('kill', !!kill);
  el.hit.style.opacity = 1; hitT = 0.12;
}
function damageFlash(v) {
  el.dmg.style.opacity = Math.min(1, v);
  clearTimeout(damageFlash._t);
  damageFlash._t = setTimeout(function () { el.dmg.style.opacity = 0; }, 130);
}

/* ---------------- radar ---------------- */
var rctx = el.radar.getContext('2d');
function drawRadar() {
  var w = el.radar.width, h = el.radar.height;
  rctx.clearRect(0, 0, w, h);
  rctx.fillStyle = 'rgba(5,11,18,0.45)';
  rctx.fillRect(0, 0, w, h);
  rctx.strokeStyle = 'rgba(0,229,255,0.25)';
  rctx.beginPath(); rctx.moveTo(w / 2, 2); rctx.lineTo(w / 2, h - 2); rctx.stroke();
  var span = Math.PI * 0.55;
  for (var i = 0; i < enemies.length; i++) {
    var e = enemies[i];
    var rel = ((e.b - ORI.yaw + Math.PI * 3) % TAU) - Math.PI;
    var x = w / 2 + Math.max(-1, Math.min(1, rel / span)) * (w / 2 - 8);
    var y = h - 6 - Math.min(1, Math.max(0, (18 - e.d) / 16)) * (h - 12);
    var off = Math.abs(rel) > span;
    rctx.fillStyle = off ? 'rgba(255,80,120,0.45)' : (e.type === 'heavy' ? '#ffd166' : '#ff3b6b');
    rctx.beginPath();
    rctx.moveTo(x, y - 4); rctx.lineTo(x + 3.5, y + 3); rctx.lineTo(x - 3.5, y + 3);
    rctx.closePath(); rctx.fill();
  }
  rctx.fillStyle = 'rgba(140,250,255,0.9)';
  rctx.fillRect(w / 2 - 3, h - 4, 6, 3);
}

/* ---------------- shooting ---------------- */
var _dir = new V3(), _tmp = new V3(), _from = new V3();
function camDir() { return _dir.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize(); }
function gunTip(out) {
  out.set(0, 0, -0.12); gunRoot.localToWorld(out); return out;
}
function fire() {
  if (S.mode !== 'play' || S.fireCd > 0 || S.reloadT > 0) return;
  var W = WEAPONS[S.skin] || WEAPONS[0];
  if (S.mag <= 0) { startReload(); return; }
  S.mag--; S.fireCd = W.rate; S.shots++;
  S.recoil = 1;
  SFX.shoot();
  muzzleFlash.material.opacity = 1;
  muzzleFlash.scale.setScalar(0.03 + Math.random() * 0.015);
  if (S.pvp) { if (window.PVP) PVP.shoot(); return; }

  var dir = camDir().clone();
  if (W.spread) {
    dir.x += (Math.random() - 0.5) * W.spread * 2;
    dir.y += (Math.random() - 0.5) * W.spread * 2;
    dir.normalize();
  }
  var from = gunTip(_from).clone();
  var best = null, bestT = 60, hitBolt = null;
  for (var i = 0; i < enemies.length; i++) {
    var en = enemies[i], p = polarPos(en.b, en.e, en.d, _tmp);
    var oc = p.clone().sub(camera.position);
    var t = oc.dot(dir);
    if (t < 0.4 || t > bestT) continue;
    var d2 = oc.lengthSq() - t * t;
    var r = en.T.r * 1.75 + 0.15;
    if (d2 <= r * r) { bestT = t; best = en; }
  }
  for (var j = 0; j < bolts.length; j++) {
    var bo = bolts[j];
    var oc2 = bo.mesh.position.clone().sub(camera.position);
    var t2 = oc2.dot(dir);
    if (t2 < 0.3 || t2 > bestT) continue;
    var dd = oc2.lengthSq() - t2 * t2;
    if (dd <= 0.16) { bestT = t2; best = null; hitBolt = bo; }
  }
  var end = camera.position.clone().add(dir.clone().multiplyScalar(Math.min(bestT, 40)));
  tracer(from, end, SKINS[S.skin].color);

  if (hitBolt) { killBolt(hitBolt, true); S.hits++; hitmark(false); SFX.hit(); S.score += 15; return; }
  if (best) {
    S.hits++;
    damageEnemy(best, W.dmg);
    hitmark(false); SFX.hit();
  }
}
function startReload() {
  var W = WEAPONS[S.skin] || WEAPONS[0];
  if (S.reloadT > 0 || S.mag >= W.mag) return;
  S.reloadT = W.reload;
  SFX.empty(); tone(220, 420, 0.12, 'square', 0.08);
}
function damageEnemy(en, dmg) {
  en.hp -= dmg;
  S.score += 8;
  en.body.material.color.setHex(0xffffff);
  en.flashT = 0.08;
  burst(polarPos(en.b, en.e, en.d, new V3()), 0xffffff, 3);
  if (en.hp <= 0) {
    S.score += en.T.score; S.kills++;
    burst(polarPos(en.b, en.e, en.d, new V3()), en.T.col, 12);
    SFX.kill(); hitmark(true);
    feed(en.type === 'heavy' ? 'تدمير ثقيل +' + en.T.score : 'إصابة قاتلة +' + en.T.score);
    removeEnemy(en);
  }
}

/* ---------------- bolts ---------------- */
function fireBolt(en) {
  var from = polarPos(en.b, en.e, en.d, new V3());
  var m = new THREE.Mesh(boltGeo, new THREE.MeshBasicMaterial({ color: 0xff5a5a }));
  m.position.copy(from);
  m.add(glow(0xff5a5a, 0.34, 0.85));
  scene.add(m);
  var dir = from.clone().negate().normalize();
  bolts.push({ mesh: m, v: dir.multiplyScalar(7.5), dmg: en.T.dmg, t: 0 });
}
function killBolt(b, byPlayer) {
  burst(b.mesh.position, 0xff5a5a, 4);
  scene.remove(b.mesh);
  b.mesh.traverse(function (o) { if (o.material) o.material.dispose(); });
  var i = bolts.indexOf(b); if (i >= 0) bolts.splice(i, 1);
  if (byPlayer) SFX.block();
}

/* ---------------- player damage ---------------- */
function hurt(dmg) {
  if (S.mode !== 'play') return;
  if (S.shieldT > 0) { SFX.block(); return; }
  S.hp -= dmg; S.sinceHit = 0; S.shake = Math.min(1, S.shake + 0.5);
  damageFlash(0.9); SFX.hurt();
  if (S.hp <= 0) { S.hp = 0; gameOver(); }
}

/* ---------------- waves ---------------- */
function startGame(mode) {
  audioInit();
  enemies.slice().forEach(removeEnemy);
  bolts.slice().forEach(function (b) { scene.remove(b.mesh); });
  bolts.length = 0;
  S.mode = 'play'; S.hp = S.maxhp; S.score = 0; S.wave = 0; S.kills = 0; S.shots = 0; S.hits = 0;
  S.energy = 100; S.mag = (WEAPONS[S.skin] || WEAPONS[0]).mag; S.reloadT = 0; S.shieldT = 0; S.shieldCd = 0; S.sinceHit = 99; S.shake = 0;
  S.waveState = 'idle'; S.waveT = 0.8;
  S.pvp = (mode === 'pvp');
  $('menu').classList.remove('on'); $('over').classList.remove('on'); $('paused').classList.remove('on');
  el.hud.classList.add('on');
  el.fire.classList.add('on'); el.shield.classList.add('on'); el.skinbtn.classList.add('on');
  lastHud = { hp: -1, score: -1, wave: -1, en: -1 };
  if (!S.pvp && window.LOBBY) LOBBY.close();
  banner('استعد', 1200);
  SFX.wave();
  if (S.pvp && window.PVP) PVP.begin();
}
function nextWave() {
  S.wave++;
  S.spawnLeft = 3 + Math.round(S.wave * 1.4);
  S.spawnT = 0.4;
  S.waveState = 'spawning';
  banner('الموجة ' + S.wave, 1500);
  SFX.wave();
}
function spawnOne() {
  var cap = S.wave < 3 ? 3 : 4;
  if (enemies.length >= cap) return;
  var heavyChance = Math.min(0.45, 0.05 + S.wave * 0.06);
  var type = Math.random() < heavyChance ? 'heavy' : 'scout';
  var spread = (Math.random() - 0.5) * 1.05;
  var b = ORI.yaw + spread;
  var d = 9 + Math.random() * 4;
  enemies.push(makeEnemy(type, b, d));
  S.spawnLeft--;
}
function gameOver() {
  S.mode = 'over';
  if (window.LOBBY) LOBBY.open();
  SFX.over();
  el.hud.classList.remove('on');
  el.fire.classList.remove('on'); el.shield.classList.remove('on'); el.skinbtn.classList.remove('on');
  var acc = S.shots ? Math.round(S.hits / S.shots * 100) : 0;
  $('stat').innerHTML = 'النقاط: <b>' + S.score + '</b><br>الموجات: ' + Math.max(0, S.wave - 1) +
    '<br>تدمير: ' + S.kills + '<br>الدقة: ' + acc + '%';
  $('over').classList.add('on');
}
function pauseGame(on) {
  if (on && S.mode === 'play') { S.mode = 'pause'; $('paused').classList.add('on'); }
  else if (!on && S.mode === 'pause') { S.mode = 'play'; $('paused').classList.remove('on'); }
}

/* ---------------- shield bubble ---------------- */
var shieldMesh = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 10),
  new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.16, side: THREE.BackSide }));
shieldMesh.visible = false;
scene.add(shieldMesh);

/* ---------------- input ---------------- */
var firing = false, look = { id: null, x: 0, y: 0 }, SENS = 0.0042;
function isBtn(t) {
  return t && (t.id === 'fire' || t.id === 'shield' || t.id === 'skinbtn' ||
    (t.closest && t.closest('.screen')));
}
app.addEventListener('pointerdown', function (e) {
  audioInit();
  if (isBtn(e.target)) return;
  if (look.id === null) { look.id = e.pointerId; look.x = e.clientX; look.y = e.clientY; }
});
app.addEventListener('pointermove', function (e) {
  if (e.pointerId !== look.id) return;
  var dx = e.clientX - look.x, dy = e.clientY - look.y;
  look.x = e.clientX; look.y = e.clientY;
  ORI.dragYaw -= dx * SENS;
  ORI.dragPitch = Math.max(-0.9, Math.min(0.9, ORI.dragPitch - dy * SENS));
});
function endLook(e) { if (e.pointerId === look.id) look.id = null; }
app.addEventListener('pointerup', endLook);
app.addEventListener('pointercancel', endLook);

function bindHold(id, down, up) {
  var n = $(id);
  n.addEventListener('pointerdown', function (e) { e.stopPropagation(); audioInit(); down(); });
  n.addEventListener('pointerup', function (e) { e.stopPropagation(); if (up) up(); });
  n.addEventListener('pointercancel', function () { if (up) up(); });
  n.addEventListener('pointerleave', function () { if (up) up(); });
}
bindHold('fire', function () { firing = true; fire(); }, function () { firing = false; });
bindHold('shield', function () {
  if (S.shieldCd > 0 || S.mode !== 'play') return;
  S.shieldT = 1.6; S.shieldCd = 7; SFX.shield();
});
bindHold('skinbtn', function () { pickSkin((S.skin + 1) % WEAPONS.length); feed((WEAPONS[S.skin] || { name: 'سلاحك' }).name); });
$('energyWrap').addEventListener('pointerdown', function (e) { e.stopPropagation(); startReload(); });

window.addEventListener('keydown', function (e) {
  if (e.code === 'Space') { e.preventDefault(); firing = true; fire(); }
  if (e.key >= '1' && e.key <= '6') pickSkin(parseInt(e.key, 10) - 1);
  if (e.key === 'Escape') pauseGame(S.mode === 'play');
});
window.addEventListener('keyup', function (e) { if (e.code === 'Space') firing = false; });
document.addEventListener('visibilitychange', function () { if (document.hidden) pauseGame(true); });

/* ---------------- skins UI ---------------- */
var ICONS = [
  '<svg viewBox="0 0 64 40"><g fill="#2c3440"><rect x="14" y="10" width="34" height="9" rx="2"/><rect x="44" y="12" width="10" height="5" rx="1"/></g><rect x="20" y="19" width="9" height="15" rx="2" fill="#121820" transform="rotate(12 24 26)"/><rect x="30" y="19" width="6" height="6" rx="1" fill="#2c3440"/><circle cx="47" cy="14" r="2" fill="#00e5ff"/><rect x="16" y="8" width="6" height="3" rx="1" fill="#00e5ff"/></svg>',
  '<svg viewBox="0 0 64 40"><g fill="#2c3440"><rect x="8" y="14" width="34" height="8" rx="2"/><rect x="40" y="16" width="18" height="4" rx="1"/><rect x="4" y="15" width="6" height="6" rx="1"/></g><rect x="24" y="22" width="7" height="12" rx="2" fill="#121820" transform="rotate(-10 27 28)"/><rect x="14" y="22" width="6" height="9" rx="1" fill="#121820"/><circle cx="56" cy="18" r="2" fill="#5cff9a"/><rect x="18" y="11" width="10" height="3" rx="1" fill="#5cff9a"/></svg>',
  '<svg viewBox="0 0 64 40"><g fill="#2c3440"><rect x="6" y="16" width="30" height="7" rx="2"/><rect x="34" y="18" width="24" height="3" rx="1"/></g><rect x="20" y="7" width="18" height="5" rx="2" fill="#171d26"/><circle cx="20" cy="9.5" r="2.6" fill="#ff2fa8"/><rect x="12" y="23" width="7" height="11" rx="2" fill="#121820" transform="rotate(-12 15 28)"/><path d="M40 23l-4 12M46 23l4 12" stroke="#171d26" stroke-width="2"/><circle cx="58" cy="19.5" r="1.6" fill="#ff2fa8"/></svg>'
];
var skinsEl = $('skins'), upInput = null;
function buildSkinUI() {
  skinsEl.innerHTML = '';
  for (var i = 0; i < WEAPONS.length; i++) {
    (function (idx) {
      var d = document.createElement('div');
      d.className = 'sk' + (idx === S.skin ? ' sel' : '');
      d.innerHTML = ICONS[idx] + '<span class="nm">' + WEAPONS[idx].name + '</span>';
      d.addEventListener('click', function () { pickSkin(idx); });
      skinsEl.appendChild(d);
    })(i);
  }
  var saved = null;
  try { saved = localStorage.getItem('havoc_gun'); } catch (e) {}
  var up = document.createElement('div');
  up.className = 'sk up' + (S.skin === 3 ? ' sel' : '');
  if (saved) {
    up.innerHTML = '<img src="' + saved + '">';
    up.addEventListener('click', function () { pickSkin(3); });
  } else {
    up.innerHTML = '<span style="font-size:19px">＋</span><span>سلاحك</span>';
    up.addEventListener('click', function () { if (upInput) upInput.click(); });
  }
  skinsEl.appendChild(up);
}
function pickSkin(i) {
  if (i === 3) {
    var saved = null;
    try { saved = localStorage.getItem('havoc_gun'); } catch (e) {}
    if (!saved) { if (upInput) upInput.click(); return; }
    S.skin = 3;
  } else {
    S.skin = i;
    S.mag = WEAPONS[i].mag;
    S.reloadT = 0;
  }
  for (var k = 0; k < gunModels.length; k++) gunModels[k].visible = (S.skin === k);
  if (customGun) customGun.visible = (S.skin === 3);
  el.wname.textContent = S.skin === 3 ? 'سلاحك' : WEAPONS[S.skin].name;
  try { localStorage.setItem('havoc_skin', String(S.skin)); } catch (e) {}
  var nodes = skinsEl.querySelectorAll('.sk');
  for (var n = 0; n < nodes.length; n++) nodes[n].classList.remove('sel');
  if (nodes[S.skin]) nodes[S.skin].classList.add('sel');
  lastHud.en = -2;
}
function makeUploader() {
  upInput = document.createElement('input');
  upInput.type = 'file'; upInput.accept = 'image/*'; upInput.style.display = 'none';
  document.body.appendChild(upInput);
  upInput.addEventListener('change', function () {
    var f = upInput.files && upInput.files[0];
    if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      var img = new Image();
      img.onload = function () {
        var max = 640, sc = Math.min(1, max / Math.max(img.width, img.height));
        var c = document.createElement('canvas');
        c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        var url = c.toDataURL('image/png');
        try { localStorage.setItem('havoc_gun', url); } catch (e) {}
        setCustomGun(url);
        buildSkinUI();
        pickSkin(3);
        feed('سلاحك جاهز');
      };
      img.src = rd.result;
    };
    rd.readAsDataURL(f);
    upInput.value = '';
  });
}

/* ---------------- performance setting ---------------- */
function applyPerf(level) {
  if (!PERF_CFG[level]) level = 'med';
  PERF.level = level;
  try { localStorage.setItem('havoc_perf', level); } catch (e) {}
  renderer.setPixelRatio(Math.min(DPR, perf().pr));
  resize();
  var btns = document.querySelectorAll('[data-perf]');
  for (var i = 0; i < btns.length; i++) {
    btns[i].classList.toggle('sel', btns[i].getAttribute('data-perf') === level);
  }
  // restart the camera at the new resolution
  try {
    if (video.srcObject) {
      var st = video.srcObject;
      st.getTracks().forEach(function (t) { t.stop(); });
      video.srcObject = null;
      startFeed();
    }
  } catch (e) {}
  if (NATIVE && NATIVE.buzz) { try { NATIVE.buzz(12); } catch (e) {} }
}
(function wirePerf() {
  var btns = document.querySelectorAll('[data-perf]');
  for (var i = 0; i < btns.length; i++) {
    btns[i].addEventListener('click', function (e) {
      e.stopPropagation();
      applyPerf(this.getAttribute('data-perf'));
      feed('الجودة: ' + (PERF_CFG[PERF.level] === PERF_CFG.low ? 'منخفض' : PERF_CFG[PERF.level] === PERF_CFG.high ? 'عالي' : 'متوسط'));
    });
  }
})();

/* ---------------- menu buttons ---------------- */
$('startBtn').addEventListener('click', function () { audioInit(); startGame(); });
$('againBtn').addEventListener('click', function () { startGame(); });
$('menuBtn').addEventListener('click', function () {
  $('over').classList.remove('on'); $('menu').classList.add('on'); S.mode = 'menu';
  if (window.LOBBY) LOBBY.open();
});
$('resumeBtn').addEventListener('click', function () { pauseGame(false); });

/* ---------------- main loop ---------------- */
var _p = new V3();
function updateEnemies(dt) {
  for (var i = enemies.length - 1; i >= 0; i--) {
    var en = enemies[i];
    en.t += dt;
    if (en.flashT > 0) {
      en.flashT -= dt;
      if (en.flashT <= 0) en.body.material.color.setHex(en.T.col);
    }
    if (en.state === 'approach') {
      en.d -= en.T.speed * dt;
      en.b += en.drift * dt * 0.4;
      en.e = en.baseE + Math.sin(en.t * 1.3 + en.phase) * 0.06;
      if (en.d <= 4.2) {
        en.d = 4.2; en.state = 'charge'; en.t = 0;
        en.chargeDur = Math.max(0.8, 1.55 - S.wave * 0.05);
        SFX.charge();
      }
    } else if (en.state === 'charge') {
      en.eye.material.color.setHex(0xff2020);
      en.halo.material.opacity = 0.3 + Math.abs(Math.sin(en.t * 20)) * 0.45;
      en.body.scale.setScalar(en.T.r * (1 + Math.sin(en.t * 20) * 0.06));
      if (en.t >= en.chargeDur) {
        fireBolt(en);
        en.state = 'cool'; en.t = 0;
        en.eye.material.color.setHex(0xffffff);
        en.halo.material.opacity = 0.32;
        en.body.scale.setScalar(en.T.r);
      }
    } else {
      en.d += 0.85 * dt;
      if (en.t > 2.1) { en.state = 'approach'; en.t = 0; en.drift = -en.drift; }
    }
    en.g.position.copy(polarPos(en.b, en.e, en.d, _p));
    en.g.lookAt(0, 0, 0);
    en.ring.rotation.z += dt * 2.4;
  }
}

var lastT = performance.now(), frameAcc = 0, frameN = 0, quality = DPR;
function loop(ts) {
  requestAnimationFrame(loop);
  var dt = (ts - lastT) / 1000; lastT = ts;
  if (dt > 0.08) dt = 0.08;
  if (dt <= 0) dt = 0.016;
  S.t += dt;

  pollOrientation();
  var yaw = ORI.yaw + ORI.dragYaw;
  var pitch = Math.max(-1.15, Math.min(1.15, ORI.pitch + ORI.dragPitch));
  camera.rotation.y = -yaw;
  camera.rotation.x = pitch;

  if (S.mode === 'play') {
    S.fireCd = Math.max(0, S.fireCd - dt);
    S.energy = Math.min(100, S.energy + 26 * dt);
    S.shieldT = Math.max(0, S.shieldT - dt);
    S.shieldCd = Math.max(0, S.shieldCd - dt);
    S.sinceHit += dt;
    if (S.sinceHit > 5 && S.hp < S.maxhp) S.hp = Math.min(S.maxhp, S.hp + 7 * dt);
    if (firing && (WEAPONS[S.skin] || WEAPONS[0]).auto) fire();
    if (S.reloadT > 0) {
      S.reloadT -= dt;
      if (S.reloadT <= 0) { S.reloadT = 0; S.mag = (WEAPONS[S.skin] || WEAPONS[0]).mag; SFX.hit(); }
    }

    if (S.pvp) { if (window.PVP) PVP.tick(dt); } else {
    updateEnemies(dt);

    for (var i = bolts.length - 1; i >= 0; i--) {
      var b = bolts[i];
      b.mesh.position.addScaledVector(b.v, dt);
      b.t += dt;
      if (b.mesh.position.length() < 1.3) { hurt(b.dmg); killBolt(b); }
      else if (b.t > 4) killBolt(b);
    }

    if (S.waveState === 'idle') {
      S.waveT -= dt;
      if (S.waveT <= 0) nextWave();
    } else if (S.waveState === 'spawning') {
      S.spawnT -= dt;
      if (S.spawnT <= 0) {
        if (S.spawnLeft > 0) { spawnOne(); S.spawnT = Math.max(0.55, 1.5 - S.wave * 0.05); }
        else S.waveState = 'fight';
      }
    } else if (S.waveState === 'fight' && enemies.length === 0) {
      S.score += 60 * S.wave;
      feed('الموجة خلصت +' + (60 * S.wave));
      S.waveState = 'idle'; S.waveT = 2.4;
    }
    }
  }

  gunRoot.visible = (S.mode === 'play' || S.mode === 'pause');
  shieldMesh.visible = S.shieldT > 0;
  if (shieldMesh.visible) shieldMesh.material.opacity = 0.1 + Math.abs(Math.sin(S.t * 9)) * 0.12;
  el.shield.classList.toggle('cool', S.shieldCd > 0);

  S.shake = Math.max(0, S.shake - dt * 2.6);
  camera.position.set((Math.random() - 0.5) * S.shake * 0.05, (Math.random() - 0.5) * S.shake * 0.05, 0);

  S.recoil = Math.max(0, S.recoil - dt * 7);
  gunRoot.position.set(gunBase.x + Math.sin(S.t * 7) * 0.003,
    gunBase.y + Math.sin(S.t * 9) * 0.004, gunBase.z + S.recoil * 0.035);
  gunRoot.rotation.x = -S.recoil * 0.22;
  if (customGun) customGun.position.y = customGun.userData.baseY + Math.sin(S.t * 8) * 0.004;
  muzzleFlash.material.opacity = Math.max(0, muzzleFlash.material.opacity - dt * 12);

  for (var p = parts.length - 1; p >= 0; p--) {
    var pt = parts[p];
    pt.t += dt;
    pt.m.position.addScaledVector(pt.v, dt);
    pt.v.y -= 3.2 * dt;
    pt.m.material.opacity = Math.max(0, 1 - pt.t / pt.life);
    pt.m.scale.setScalar(Math.max(0.15, 1 - pt.t / pt.life));
    if (pt.t >= pt.life) {
      scene.remove(pt.m); pt.m.material.dispose(); parts.splice(p, 1);
    }
  }
  for (var q = tracers.length - 1; q >= 0; q--) {
    var tr = tracers[q];
    tr.t += dt;
    tr.l.material.opacity = Math.max(0, 0.95 * (1 - tr.t / tr.life));
    if (tr.t >= tr.life) { tr.l.visible = false; linePool.push(tr.l); tracers.splice(q, 1); }
  }
  if (hitT > 0) { hitT -= dt; if (hitT <= 0) el.hit.style.opacity = 0; }

  hudUpdate();
  if (S.mode === 'play' && perf().radar) drawRadar();

  renderer.render(scene, camera);

}

/* ---------------- boot ---------------- */
var gunBase = new V3();
function boot() {
  try { var lv = localStorage.getItem('havoc_perf'); if (lv && PERF_CFG[lv]) PERF.level = lv; } catch (e) {}
  renderer.setPixelRatio(Math.min(DPR, perf().pr));
  var pbtns = document.querySelectorAll('[data-perf]');
  for (var pi = 0; pi < pbtns.length; pi++) pbtns[pi].classList.toggle('sel', pbtns[pi].getAttribute('data-perf') === PERF.level);
  resize();
  gunBase.copy(gunRoot.position);
  startFeed();
  initOrientation();
  makeUploader();
  var sk = 0, g = null;
  try { sk = parseInt(localStorage.getItem('havoc_skin') || '0', 10); g = localStorage.getItem('havoc_gun'); } catch (e) {}
  S.skin = isNaN(sk) ? 0 : sk;
  if (S.skin === 6) S.skin = 3;
  if (S.skin === 3 && !g) S.skin = 0;
  if (g) setCustomGun(g);
  for (var k = 0; k < gunModels.length; k++) gunModels[k].visible = (S.skin === k);
  el.wname.textContent = S.skin === 3 ? 'سلاحك' : WEAPONS[S.skin].name;
  buildSkinUI();
  window.__H = { S: S, ORI: ORI, camera: camera, gunRoot: gunRoot, enemies: enemies, bolts: bolts,
    scene: scene, renderer: renderer, startGame: startGame, fire: fire, SKINS: SKINS,
    glow: glow, tracer: tracer, SFX: SFX, WEAPONS: WEAPONS, feed: feed, banner: banner, hitmark: hitmark,
    damageFlash: damageFlash, el: el, burstList: parts, tick: loop, pickSkin: pickSkin };
  requestAnimationFrame(loop);
  document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
  document.addEventListener('dblclick', function (e) { e.preventDefault(); });
}
boot();
})();
