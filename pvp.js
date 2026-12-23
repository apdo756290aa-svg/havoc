/* HAVOC — PvP rooms (up to 8 players). Only position/heading/hits travel on the
   network: no camera frame, no audio, ever leaves the device. */
(function () {
'use strict';
var H = window.__H, S = H.S, T = window.THREE;
var V3 = T.Vector3;

var COLORS = [0x00e5ff, 0xff2fa8, 0x5cff9a, 0xffc247, 0xb46bff, 0xff7a3b, 0x9ad0ff, 0xff5a5a];
var P = {
  active: false, code: '', host: false, id: '', name: '',
  peer: null, conns: {}, players: {}, order: [], avatars: {}, pending: {},
  myX: 0, myZ: 0, mv: 0, sendT: 0, hp: 100, score: 0, color: 0,
  joined: false
};
window.PVP = P;

/* ---------- name tag ---------- */
function makeTag(name, color) {
  var c = document.createElement('canvas'); c.width = 256; c.height = 80;
  var tex = new T.CanvasTexture(c);
  var spr = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
  spr.scale.set(0.95, 0.30, 1);
  spr.userData = { c: c, ctx: c.getContext('2d'), tex: tex, name: name, hp: 100, color: color };
  drawTag(spr);
  return spr;
}
function drawTag(spr) {
  var u = spr.userData, x = u.ctx, w = u.c.width, h = u.c.height;
  x.clearRect(0, 0, w, h);
  x.font = 'bold 30px -apple-system,Roboto,sans-serif';
  x.textAlign = 'center';
  x.fillStyle = '#eafcff';
  x.fillText(u.name, w / 2, 34);
  x.fillStyle = 'rgba(255,255,255,0.22)';
  x.fillRect(24, 48, w - 48, 12);
  x.fillStyle = '#' + ('000000' + u.color.toString(16)).slice(-6);
  x.fillRect(24, 48, (w - 48) * Math.max(0, Math.min(1, u.hp / 100)), 12);
  u.tex.needsUpdate = true;
}

/* ---------- avatar ---------- */
function makeAvatar(color, name) {
  var g = new T.Group();
  var body = new T.Mesh(new T.CylinderGeometry(0.15, 0.23, 0.62, 8), new T.MeshBasicMaterial({ color: color }));
  body.position.y = 0.05;
  var head = new T.Mesh(new T.SphereGeometry(0.15, 10, 8), new T.MeshBasicMaterial({ color: 0x232a34 }));
  head.position.y = 0.5;
  var visor = new T.Mesh(new T.BoxGeometry(0.21, 0.055, 0.05), new T.MeshBasicMaterial({ color: color }));
  visor.position.set(0, 0.51, 0.14);
  var ring = new T.Mesh(new T.TorusGeometry(0.36, 0.018, 4, 14),
    new T.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.55 }));
  ring.rotation.x = Math.PI / 2; ring.position.y = -0.32;
  var halo = H.glow(color, 1.0, 0.3); halo.position.y = 0.2;
  var tag = makeTag(name, color); tag.position.y = 0.86;
  g.add(body, head, visor, ring, halo, tag);
  H.scene.add(g);
  return { g: g, ring: ring, tag: tag, color: color, name: name };
}
function killAvatar(a) {
  H.scene.remove(a.g);
  a.g.traverse(function (o) { if (o.material) o.material.dispose(); });
}

/* ---------- helpers ---------- */
function code4() {
  var A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', s = '';
  for (var i = 0; i < 4; i++) s += A.charAt(Math.floor(Math.random() * A.length));
  return s;
}
function msg(t) {
  var m = document.getElementById('roommsg');
  if (m) m.textContent = t || '';
}
function badge() {
  var b = document.getElementById('roombadge');
  if (!b) return;
  if (!P.active) { b.classList.remove('on'); return; }
  b.classList.add('on');
  b.textContent = 'غرفة ' + P.code + ' · ' + (P.order.length) + ' لاعب';
}
function relBearing(tx, tz) {
  var dx = tx - P.myX, dz = tz - P.myZ;
  var d = Math.sqrt(dx * dx + dz * dz);
  var b = Math.atan2(dx, -dz);
  return { b: b, d: d };
}

/* ---------- network ---------- */
function peerOpts() { return { debug: 0, config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:global.stun.twilio.com:3478' }] } }; }

P.create = function () {
  var c = document.getElementById('codeInput');
  if (c) c.value = code4();
  msg('الكود جاهز — دوس «ادخل» وبعدين ابعت الكود لصحابك.');
};
P.join = function (code) {
  code = (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 3) { msg('اكتب كود الغرفة (٤ حروف/أرقام)'); return; }
  P.code = code; P.name = 'لاعب';
  msg('بوصّل بالغرفة…');
  var pid = 'havoc' + code.toLowerCase();
  var p = new window.Peer(pid, peerOpts());
  P.peer = p;
  p.on('open', function () { P.host = true; P.id = pid; hostReady(); });
  p.on('error', function (e) {
    if (e.type === 'unavailable-id') { try { p.destroy(); } catch (x) {} startClient(code); }
    else if (e.type === 'network' || e.type === 'server-error') msg('مش قادر أوصل بالسيرفر — اتأكد من النت وجرّب تاني');
    else msg('خطأ: ' + e.type);
  });
};

function hostReady() {
  var p = P.peer;
  P.players[P.id] = { i: P.id, n: 'أنت', c: 0, x: 0, z: 0, h: 0, hp: 100, sc: 0 };
  P.order = [P.id];
  p.on('connection', function (conn) {
    if (P.order.length >= 8) {
      try { conn.on('open', function () { conn.send({ t: 'x' }); setTimeout(function () { conn.close(); }, 500); }); } catch (e) {}
      return;
    }
    conn.on('data', function (d) {
      if (d.t === 'req') { P.pending[conn.peer] = { conn: conn, name: d.n || 'لاعب' }; showReq(); return; }
      hostData(conn.peer, d);
    });
    conn.on('close', function () {
      delete P.pending[conn.peer];
      delete P.conns[conn.peer];
      delete P.players[conn.peer];
      P.order = P.order.filter(function (x) { return x !== conn.peer; });
      var a = P.avatars[conn.peer]; if (a) { killAvatar(a); delete P.avatars[conn.peer]; }
      badge(); msg('');
    });
    conn.on('error', function () {});
  });
  P.joined = true;
  if (window.LOBBY) LOBBY.host(P.code);
  beginPlay();
  msg('الغرفة مفتوحة — ابعت الكود ' + P.code + ' لصحابك.');
}

function startClient(code) {
  var p = new window.Peer(peerOpts());
  P.peer = p; P.host = false;
  p.on('open', function (id) {
    P.id = id;
    var conn = p.connect('havoc' + code.toLowerCase(), { reliable: true, serialization: 'json' });
    P.conns.host = conn;
    conn.on('open', function () {
      conn.send({ t: 'req', n: P.name });
      msg('مستني موافقة صاحب الغرفة…');
    });
    conn.on('data', function (d) {
      if (d.t === 'ok') { P.joined = true; beginPlay(); msg('دخلت الغرفة ' + P.code); return; }
      if (d.t === 'no') { msg('صاحب الغرفة رفض الدخول'); try { conn.close(); } catch (e) {} return; }
      if (d.t === 'x') { msg('الغرفة اتملت (٨ لاعبين)'); return; }
      clientData(d);
    });
    conn.on('close', function () { msg('اتفصلت من الغرفة'); P.stop(); });
  });
  p.on('error', function (e) {
    if (e.type === 'peer-unavailable') msg('مفيش غرفة بالكود ده — اتأكد من الكود أو اعمل كود جديد');
    else if (e.type === 'network' || e.type === 'server-error') msg('مش قادر أوصل بالسيرفر — اتأكد من النت');
    else msg('خطأ: ' + e.type);
  });
}

function addPlayer(peer, name) {
  var idx = P.order.length % COLORS.length;
  P.players[peer] = { i: peer, n: name || ('لاعب ' + (P.order.length + 1)), c: idx,
    x: (Math.random() - 0.5) * 8, z: (Math.random() - 0.5) * 8, h: 0, hp: 100, sc: 0 };
  P.order.push(peer);
  badge();
  if (window.LOBBY) LOBBY.updateHost(P.order.length);
}

function hostData(from, d) {
  if (d.t === 's') {
    var p = P.players[from];
    if (p) { p.x = d.x; p.z = d.z; p.h = d.h; }
  } else if (d.t === 'sh') {
    hit(d.tg, from, d.dm);
  }
}

function clientData(d) {
  if (d.t === 'w') {
    for (var i = 0; i < d.p.length; i++) {
      var q = d.p[i];
      P.players[q.i] = q;
      if (q.i === P.id) { P.hp = q.hp; P.score = q.sc; }
    }
    P.order = d.p.map(function (q) { return q.i; });
    badge();
  } else if (d.t === 'x') {
    msg('الغرفة اتملت (٨ لاعبين)');
  }
}

function hit(targetId, shooterId, dmg) {
  var t = P.players[targetId], s = P.players[shooterId];
  if (!t) return;
  t.hp -= dmg;
  if (t.hp <= 0) {
    t.hp = 100;
    t.x = (Math.random() - 0.5) * 26;
    t.z = (Math.random() - 0.5) * 26;
    if (s) s.sc += 100;
    if (targetId === P.id) { P.hp = 100; }
  }
  if (shooterId === P.id) P.score = (s ? s.sc : P.score);
  if (targetId === P.id) P.hp = t.hp;
}

function broadcast() {
  var arr = [];
  for (var i = 0; i < P.order.length; i++) {
    var q = P.players[P.order[i]];
    if (q) arr.push({ i: q.i, n: q.n, c: q.c, x: +q.x.toFixed(2), z: +q.z.toFixed(2), h: +q.h.toFixed(2), hp: Math.round(q.hp), sc: q.sc });
  }
  var packet = { t: 'w', p: arr };
  for (var k in P.conns) {
    try { P.conns[k].send(packet); } catch (e) {}
  }
}

/* ---------- join approval ---------- */
function showReq() {
  var keys = Object.keys(P.pending);
  var box = document.getElementById('reqbox'), txt = document.getElementById('reqtxt');
  if (!keys.length) { box.classList.remove('on'); return; }
  var first = P.pending[keys[0]];
  txt.textContent = (first.name || 'لاعب') + ' بيطلب يدخل الغرفة' + (keys.length > 1 ? ' (+' + (keys.length - 1) + ')' : '');
  box.classList.add('on');
  P.curReq = keys[0];
}
function answerReq(ok) {
  var peer = P.curReq;
  var ent = peer && P.pending[peer];
  if (!ent) { showReq(); return; }
  delete P.pending[peer];
  try {
    if (ok) {
      P.conns[peer] = ent.conn;
      addPlayer(peer, ent.name);
      ent.conn.send({ t: 'ok' });
    } else {
      ent.conn.send({ t: 'no' });
      setTimeout(function () { try { ent.conn.close(); } catch (e) {} }, 400);
    }
  } catch (e) {}
  showReq();
}
function wireReq() {
  var y = document.getElementById('reqYes'), n = document.getElementById('reqNo');
  if (y) y.addEventListener('click', function (e) { e.stopPropagation(); answerReq(true); });
  if (n) n.addEventListener('click', function (e) { e.stopPropagation(); answerReq(false); });
}

/* ---------- gameplay hooks ---------- */
function beginPlay() {
  P.active = true;
  P.myX = 0; P.myZ = 0; P.mv = 0;
  H.S.pvp = true;
  H.startGame('pvp');
  badge();
  document.getElementById('movepad').classList.add('on');
  var wl = document.querySelector('#wavebox .lbl');
  if (wl) wl.textContent = 'لاعبين';
}

P.begin = function () {
  P.myX = 0; P.myZ = 0; P.hp = 100; P.score = 0;
  var me = P.players[P.id];
  if (me) { me.hp = 100; me.sc = 0; }
};

P.stop = function () {
  P.active = false;
  if (window.LOBBY) { LOBBY.stopHost(); LOBBY.open(); }
  try { if (P.peer) P.peer.destroy(); } catch (e) {}
  P.peer = null; P.conns = {}; P.players = {}; P.order = [];
  for (var k in P.avatars) killAvatar(P.avatars[k]);
  P.avatars = {};
  document.getElementById('movepad').classList.remove('on');
  var wl2 = document.querySelector('#wavebox .lbl');
  if (wl2) wl2.textContent = 'الموجة';
  document.getElementById('roombadge').classList.remove('on');
  if (H.S) H.S.pvp = false;
};

P.tick = function (dt) {
  if (!P.active) return;
  // move me (strafe left/right along my own right vector)
  if (P.mv !== 0) {
    var h = H.ORI.yaw + H.ORI.dragYaw;
    var rx = Math.cos(h), rz = Math.sin(h);
    P.myX += rx * P.mv * 2.6 * dt;
    P.myZ += rz * P.mv * 2.6 * dt;
    P.myX = Math.max(-24, Math.min(24, P.myX));
    P.myZ = Math.max(-24, Math.min(24, P.myZ));
  }
  var me = P.players[P.id];
  if (me) { me.x = P.myX; me.z = P.myZ; me.h = H.ORI.yaw + H.ORI.dragYaw; }

  // send state
  P.sendT += dt;
  if (P.sendT > 0.08) {
    P.sendT = 0;
    if (P.host) broadcast();
    else if (P.conns.host) {
      try {
        P.conns.host.send({ t: 's', x: +P.myX.toFixed(2), z: +P.myZ.toFixed(2), h: +(H.ORI.yaw + H.ORI.dragYaw).toFixed(2) });
      } catch (e) {}
    }
  }

  // draw others
  for (var i = 0; i < P.order.length; i++) {
    var id = P.order[i];
    if (id === P.id) continue;
    var q = P.players[id];
    if (!q) continue;
    var a = P.avatars[id];
    if (!a) { a = P.avatars[id] = makeAvatar(COLORS[q.c % COLORS.length], q.n); }
    var rb = relBearing(q.x, q.z);
    var d = Math.max(1.2, Math.min(30, rb.d));
    a.g.position.set(Math.sin(rb.b) * d, -0.75, -Math.cos(rb.b) * d);
    a.g.lookAt(0, -0.75, 0);
    a.ring.rotation.z += dt * 1.6;
    if (a.tag.userData.hp !== q.hp) { a.tag.userData.hp = q.hp; drawTag(a.tag); }
  }
  // drop avatars for players who left
  for (var k in P.avatars) {
    if (P.order.indexOf(k) < 0) { killAvatar(P.avatars[k]); delete P.avatars[k]; }
  }
  // keep my HUD in sync
  H.S.hp = P.hp;
  H.S.score = P.score;
  H.S.wave = Math.max(1, P.order.length);
};

/* what the trigger hits in a room */
P.shoot = function () {
  var dir = new V3(0, 0, -1).applyQuaternion(H.camera.quaternion).normalize();
  var from = new V3(0, 0, -0.12);
  H.gunRoot.localToWorld(from);
  var hdir = new V3(dir.x, 0, dir.z);
  if (hdir.lengthSq() < 1e-6) hdir.set(0, 0, -1);
  hdir.normalize();
  var best = null, bestT = 35;
  for (var i = 0; i < P.order.length; i++) {
    var id = P.order[i];
    if (id === P.id) continue;
    var q = P.players[id];
    if (!q) continue;
    var rb = relBearing(q.x, q.z);
    var d = Math.max(1.2, Math.min(30, rb.d));
    var px = Math.sin(rb.b) * d, pz = -Math.cos(rb.b) * d;
    // horizontal closest approach of the aim ray to the player's column
    var vx = px - H.camera.position.x, vz = pz - H.camera.position.z;
    var th = vx * hdir.x + vz * hdir.z;
    if (th < 0.6 || th > bestT) continue;
    var hx = H.camera.position.x + hdir.x * th, hz = H.camera.position.z + hdir.z * th;
    var dd = Math.hypot(hx - px, hz - pz);
    if (dd > 0.55) continue;
    // and the height of the ray at that point must cross the body (feet -1.45 .. head -0.05)
    var ry = H.camera.position.y + dir.y * th;
    var dy = ry < -1.45 ? (-1.45 - ry) : (ry > -0.05 ? ry + 0.05 : 0);
    if (dy > 0.4) continue;
    bestT = th; best = { id: id, pos: new V3(px, -0.75, pz) };
  }
  var end = H.camera.position.clone().add(dir.clone().multiplyScalar(Math.min(bestT, 35)));
  H.tracer(from, end, COLORS[0]);
  if (best) {
    H.SFX.hit();
    H.hitmark(false);
    burstAt(best.pos, COLORS[0]);
    var W = H.WEAPONS[H.S.skin] || H.WEAPONS[0];
    if (P.host) hit(best.id, P.id, W.dmg);
    else if (P.conns.host) { try { P.conns.host.send({ t: 'sh', tg: best.id, dm: W.dmg }); } catch (e) {} }
  }
};
function burstAt(pos, color) {
  for (var i = 0; i < 5; i++) {
    var m = new T.Mesh(new T.BoxGeometry(0.06, 0.06, 0.06), new T.MeshBasicMaterial({ color: color, transparent: true }));
    m.position.copy(pos);
    H.scene.add(m);
    H.burstList.push({ m: m, t: 0, life: 0.4, v: new V3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3) });
  }
}

/* ---------- menu wiring ---------- */
function wire() {
  var jb = document.getElementById('joinBtn');
  var nb = document.getElementById('newCodeBtn');
  var ci = document.getElementById('codeInput');
  if (nb) nb.addEventListener('click', function () { P.create(); });
  if (jb) jb.addEventListener('click', function () {
    var v = (ci && ci.value) ? ci.value.trim() : '';
    if (!v) { msg('اكتب كود الغرفة أو دوس «كود جديد»'); return; }
    P.join(v);
  });
  var ml = document.getElementById('mleft'), mr = document.getElementById('mright');
  function hold(btn, val) {
    if (!btn) return;
    btn.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); P.mv = val; });
    btn.addEventListener('pointerup', function (e) { e.stopPropagation(); if (P.mv === val) P.mv = 0; });
    btn.addEventListener('pointercancel', function () { if (P.mv === val) P.mv = 0; });
    btn.addEventListener('pointerleave', function () { if (P.mv === val) P.mv = 0; });
  }
  hold(ml, -1); hold(mr, 1);
}
function boot2() { wire(); wireReq(); }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot2);
else boot2();
})();
