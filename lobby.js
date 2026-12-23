/* HAVOC — public room list over MQTT (free public broker, no account).
   Only a room code, a player count and a mode go on the wire. */
(function () {
'use strict';
var BROKER = 'wss://broker.hivemq.com:8884/mqtt';
var TOPIC = 'havoc/v1/rooms';
var L = {
  ws: null, ready: false, cid: 'havoc' + Math.random().toString(36).slice(2, 9),
  rooms: {}, pid: 1, want: false, announce: null, aTimer: null, pingTimer: null, retry: 0, rx: 0, tx: 0, lastErr: ''
};
window.LOBBY = L;

/* ---------- tiny MQTT 3.1.1 client (QoS 0 only) ---------- */
function varLen(n) {
  var out = [];
  do { var d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; out.push(d); } while (n > 0);
  return new Uint8Array(out);
}
function utf8(s) {
  var b = new TextEncoder().encode(s), o = new Uint8Array(b.length + 2);
  o[0] = (b.length >> 8) & 255; o[1] = b.length & 255; o.set(b, 2);
  return o;
}
function concat(list) {
  var len = 0, i;
  for (i = 0; i < list.length; i++) len += list[i].length;
  var out = new Uint8Array(len), off = 0;
  for (i = 0; i < list.length; i++) { out.set(list[i], off); off += list[i].length; }
  return out;
}
function packet(type, body) {
  var v = varLen(body.length);
  var out = new Uint8Array(1 + v.length + body.length);
  out[0] = type; out.set(v, 1); out.set(body, 1 + v.length);
  return out;
}
function connectPacket() {
  var vh = concat([utf8('MQTT'), new Uint8Array([4, 0x02, 0, 60])]);
  return packet(0x10, concat([vh, utf8(L.cid)]));
}
function subscribePacket(topic) {
  return packet(0x82, concat([new Uint8Array([L.pid >> 8, L.pid & 255]), utf8(topic), new Uint8Array([0])]));
}
function publishPacket(topic, msg) {
  return packet(0x30, concat([utf8(topic), new TextEncoder().encode(msg)]));
}

function connect() {
  if (L.ws) { try { L.ws.close(); } catch (e) {} }
  var ws;
  try { ws = new WebSocket(BROKER); } catch (e) { return; }
  ws.binaryType = 'arraybuffer';
  L.ws = ws;
  ws.onopen = function () { ws.send(connectPacket()); };
  ws.onmessage = function (ev) {
    var buf = new Uint8Array(ev.data);
    if (!buf.length) return;
    var type = buf[0] >> 4;
    L.rx++;
    if (type === 2) {                     // CONNACK
      L.ready = true; L.retry = 0;
      if (L.want) ws.send(subscribePacket(TOPIC));
      if (L.announce) startAnnounce();
      L.pingTimer = setInterval(function () {
        if (L.ws && L.ws.readyState === 1) L.ws.send(new Uint8Array([0xC0, 0x00]));
      }, 30000);
    } else if (type === 3) {              // PUBLISH
      var off = 1;
      while (buf[off] & 0x80) off++;
      off++;
      var tlen = (buf[off] << 8) | buf[off + 1];
      off += 2 + tlen;
      var payload = new TextDecoder().decode(buf.slice(off));
      onMessage(payload);
    }
  };
  ws.onclose = function () {
    L.ready = false;
    if (L.pingTimer) { clearInterval(L.pingTimer); L.pingTimer = null; }
    if (L.retry < 4 && (L.want || L.announce)) {
      L.retry++;
      setTimeout(connect, 1200 * L.retry);
    }
  };
  ws.onerror = function (e) { L.lastErr = 'wserr'; };
}

function onMessage(payload) {
  var d;
  try { d = JSON.parse(payload); } catch (e) { return; }
  if (!d || !d.c) return;
  if (d.t && (Date.now() - d.t) > 14000) return;
  if (d.c === L.selfCode) return;
  d.seen = Date.now();
  L.rooms[d.c] = d;
  render();
}

/* ---------- public API ---------- */
L.open = function () {
  L.want = true;
  if (!L.ws || L.ws.readyState > 1) connect();
  else if (L.ready && L.ws) L.ws.send(subscribePacket(TOPIC));
};
L.close = function () {
  L.want = false;
  render();
};
L.host = function (code, name) {
  L.selfCode = code;
  L.announce = { c: code, n: name || '', m: 8, t: Date.now() };
  if (!L.ws || L.ws.readyState > 1) connect();
  else if (L.ready) startAnnounce();
};
L.updateHost = function (count) {
  if (L.announce) { L.announce.p = count; L.announce.t = Date.now(); }
};
L.stopHost = function () {
  L.announce = null;
  if (L.aTimer) { clearInterval(L.aTimer); L.aTimer = null; }
};
function startAnnounce() {
  if (L.aTimer) clearInterval(L.aTimer);
  function send() {
    if (!L.announce || !L.ws || L.ws.readyState !== 1) return;
    L.announce.t = Date.now();
    try { L.ws.send(publishPacket(TOPIC, JSON.stringify(L.announce))); L.tx++; } catch (e) { L.lastErr = '' + e; }
  }
  send();
  L.aTimer = setInterval(send, 3000);
}

/* ---------- list UI ---------- */
function render() {
  var box = document.getElementById('roomlist');
  if (!box) return;
  var now = Date.now(), keys = Object.keys(L.rooms), html = '';
  var live = [];
  for (var i = 0; i < keys.length; i++) {
    var r = L.rooms[keys[i]];
    if (now - r.seen > 14000) { delete L.rooms[keys[i]]; continue; }
    live.push(r);
  }
  live.sort(function (a, b) { return b.seen - a.seen; });
  for (var j = 0; j < live.length && j < 6; j++) {
    var q = live[j];
    html += '<div class="roomrow"><span class="rc">' + q.c + '</span>' +
      '<span class="rp">' + (q.p || 1) + '/' + (q.m || 8) + '</span>' +
      '<button class="btn ghost small rj" data-code="' + q.c + '">دخول</button></div>';
  }
  box.innerHTML = html || (L.want ? '<div class="rnone">مفيش غرف مفتوحة دلوقتي — اعمل كود جديد</div>' : '');
  var btns = box.querySelectorAll('.rj');
  for (var k = 0; k < btns.length; k++) {
    btns[k].addEventListener('click', function () {
      var c = this.getAttribute('data-code');
      var ci = document.getElementById('codeInput');
      if (ci) ci.value = c;
      if (window.PVP) window.PVP.join(c);
    });
  }
}
setInterval(function () { if (L.want) render(); }, 4000);
(function autoOpen() {
  function go() {
    var m = document.getElementById('menu');
    if (m && m.classList.contains('on')) L.open();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go);
  else go();
})();
})();
