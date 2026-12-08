/*! Victis "Delete protection" for web and Capacitor apps. Apache-2.0. No libraries, no network, nothing loaded from anywhere.
 *
 * Derek, 2026-12-08, on whether a child with a parent's phone could delete their data: "Add it to all apps".
 * Two parts, both on this phone (or computer) only:
 *   - an optional delete PIN, off until someone sets it, asked before anything is deleted. It is kept only as a
 *     PBKDF2-SHA256 hash (WebCrypto, random salt, 150,000 rounds). Five wrong tries in a row mean a 1-minute wait,
 *     doubling with each further miss, kept across reloads. Forgot it: a 24-hour wait, then it turns off by itself.
 *   - Recently deleted: a copy of everything deleted, kept for 30 days so it can be brought back. A forgotten PIN
 *     costs nothing because of it.
 *
 *   <script src="js/victis-delete-guard.js"></script>
 *   VictisDeleteGuard.init({ app: 'victis-caregiver-life', name: 'Caregiver Life', restore: async (item) => true });
 *   if (!(await VictisDeleteGuard.allow({ what: 'this medicine' }))) return;          // the PIN, when one is set
 *   VictisDeleteGuard.keep({ kind: 'med', label: 'Medicine: Sample Pill', data: med });  // throws: delete nothing
 *   ...then the delete itself...
 *   VictisDeleteGuard.openSettings();  // the "Delete protection" row on More / Settings
 *   VictisDeleteGuard.openTrash();     // Recently deleted
 *
 * Words: the sheets say "phone" inside the Android app (Capacitor's native platform, or the window.__victisAndroid flag
 * some Victis apps set in their Android wrapper) and "device" on a website or computer. init({ device: 'phone' }) or
 * init({ device: 'device' }) overrides that.
 *
 * Storage: localStorage keys "victis-delete-guard.<app>.pin", ".tries", ".forgot" and ".trash" (inside Victis Dev
 * every app tab shares one origin, so every key carries the app's repo name). init({ store: { get(key), set(key,
 * value) } }) swaps localStorage for the app's own synchronous store: get returns a string or null, set(key, null)
 * removes the key, and set throws (or returns false) when it can't write.
 *
 * Keep this file identical in every app (the master copy is Z:\Workshop\VictisApps\_kits\delete-guard\web\).
 */
(function (root) {
  'use strict';
  var DAY = 86400000;
  var KEEP_DAYS = 30, FORGOT_WAIT = DAY, ITERATIONS = 150000;
  var FREE_TRIES = 5, FIRST_WAIT = 60000, MAX_WAIT = DAY;
  var PIN_RE = /^[0-9]{4,8}$/;
  var cfg = null;

  /** "phone" inside the Android app, "device" on a website or computer; init({ device }) overrides it. */
  function where() {
    if (cfg && (cfg.device === 'phone' || cfg.device === 'device')) return cfg.device;
    try {
      var cap = root.Capacitor;
      if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return 'phone';
    } catch (e) { /* not inside the app */ }
    return root.__victisAndroid === true ? 'phone' : 'device';
  }
  function notKept() { return "Couldn't keep a copy in Recently deleted, so nothing was deleted. The " + where() + "'s storage may be full: emptying Recently deleted or freeing some space makes room."; }

  // ---- Storage ----------------------------------------------------------------------------------------------------
  var local = {
    get: function (k) { try { return root.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { if (v == null) root.localStorage.removeItem(k); else root.localStorage.setItem(k, v); },
  };
  function need() { if (!cfg) throw new Error('VictisDeleteGuard.init() first'); }
  function now() { return Date.now(); }
  function key(name) { return 'victis-delete-guard.' + cfg.app + '.' + name; }
  function db() { return cfg.store || local; }
  function read(name, fallback) {
    try {
      var raw = db().get(key(name));
      if (raw == null || raw === '') return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  /** Throws when it can't be written. */
  function write(name, value) {
    if (db().set(key(name), value == null ? null : JSON.stringify(value)) === false) throw new Error('not written');
  }
  function writeQuiet(name, value) { try { write(name, value); return true; } catch (e) { return false; } }
  function copy(v) { return v === undefined ? null : JSON.parse(JSON.stringify(v)); }
  function newId() {
    var b = new Uint8Array(12), s = '';
    if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(b);
    else for (var i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
    for (var j = 0; j < b.length; j++) s += (b[j] < 16 ? '0' : '') + b[j].toString(16);
    return 'd' + now().toString(36) + s;
  }

  // ---- Recently deleted -----------------------------------------------------------------------------------------
  function valid(x) { return x && typeof x === 'object' && typeof x.id === 'string' && typeof x.at === 'number' && isFinite(x.at); }
  /** The trash still in date. Items older than 30 days are removed as it reads. */
  function purge() {
    var all = read('trash', []);
    if (!Array.isArray(all)) all = [];
    var cutoff = now() - KEEP_DAYS * DAY;
    var fresh = all.filter(function (x) { return valid(x) && x.at >= cutoff; });
    if (fresh.length !== all.length) writeQuiet('trash', fresh.length ? fresh : null);
    return fresh;
  }
  /** Runs on init and on every call: drops old trash, and turns the PIN off once a forgotten-PIN wait has ended. */
  function tick() {
    need();
    var f = read('forgot', null);
    if (f && typeof f.until === 'number' && f.until <= now()) {
      writeQuiet('pin', null); writeQuiet('tries', null); writeQuiet('forgot', null);
    }
    return purge();
  }
  function keep(o) {
    var list = tick();
    if (!o || !o.kind) throw new Error('VictisDeleteGuard.keep needs a kind');
    var item;
    try {
      item = { id: newId(), kind: String(o.kind).slice(0, 40), label: String(o.label || 'Something deleted').slice(0, 200), data: copy(o.data), at: now() };
      list.push(item);
      write('trash', list);
      var back = read('trash', []);
      if (!Array.isArray(back) || !back.some(function (x) { return x && x.id === item.id; })) throw new Error('not kept');
    } catch (e) {
      var err = new Error(notKept());
      err.code = 'VDG_NOT_KEPT';
      throw err;
    }
    return item.id;
  }
  function list() {
    return tick().slice().sort(function (a, b) { return b.at - a.at; }).map(copy);
  }
  function remove(id) {
    var all = tick(), left = all.filter(function (x) { return x.id !== id; });
    if (left.length === all.length) return false;
    write('trash', left.length ? left : null);
    return true;
  }
  function emptyTrash() { write('trash', null); }

  // ---- The PIN --------------------------------------------------------------------------------------------------
  function subtle() { return root.crypto && root.crypto.subtle && root.TextEncoder ? root.crypto.subtle : null; }
  function b64(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return root.btoa(s); }
  function unb64(s) { var bin = root.atob(s), out = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
  function derive(pin, salt, rounds) {
    var c = subtle();
    if (!c) return Promise.reject(new Error("This browser can't keep a PIN safely."));
    return c.importKey('raw', new root.TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']).then(function (k) {
      return c.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: rounds }, k, 256);
    }).then(function (bits) { return new Uint8Array(bits); });
  }
  function pinRecord() { var r = read('pin', null); return r && typeof r.salt === 'string' && typeof r.hash === 'string' ? r : null; }
  function hasPin() { tick(); return !!pinRecord(); }
  function savePin(pin) {
    if (!PIN_RE.test(pin)) return Promise.reject(new Error('A PIN is 4 to 8 numbers.'));
    var salt = new Uint8Array(16);
    root.crypto.getRandomValues(salt);
    return derive(pin, salt, ITERATIONS).then(function (h) {
      write('pin', { v: 1, alg: 'PBKDF2-SHA256', iter: ITERATIONS, salt: b64(salt), hash: b64(h) });
      writeQuiet('tries', null); writeQuiet('forgot', null);
    });
  }
  function tries() { var t = read('tries', null); return t && typeof t.n === 'number' ? { n: t.n, until: +t.until || 0 } : { n: 0, until: 0 }; }
  function lockedUntil() { var u = tries().until; return u > now() ? u : 0; }
  function triesLeft() { return Math.max(0, FREE_TRIES - tries().n); }
  function missed() {
    var t = tries();
    t.n += 1;
    if (t.n >= FREE_TRIES) t.until = now() + Math.min(MAX_WAIT, FIRST_WAIT * Math.pow(2, t.n - FREE_TRIES));
    writeQuiet('tries', t);
  }
  /** 'ok', 'wrong' or 'locked'. A right PIN during a wait still counts as locked. */
  function checkPin(pin) {
    var rec = pinRecord();
    if (!rec) return Promise.resolve('ok');
    if (lockedUntil()) return Promise.resolve('locked');
    return derive(String(pin), unb64(rec.salt), rec.iter || ITERATIONS).then(function (h) {
      var want = unb64(rec.hash), diff = want.length ^ h.length;
      for (var i = 0; i < h.length && i < want.length; i++) diff |= h[i] ^ want[i];
      if (diff === 0) { writeQuiet('tries', null); return 'ok'; }
      missed();
      return lockedUntil() ? 'locked' : 'wrong';
    });
  }
  function forgotUntil() { var f = read('forgot', null); return f && typeof f.until === 'number' && f.until > now() ? f.until : 0; }
  function status() {
    var t = tick();
    return { pin: !!pinRecord(), forgotUntil: forgotUntil(), lockedUntil: lockedUntil(), kept: t.length };
  }

  // ---- Words ----------------------------------------------------------------------------------------------------
  function fmtDate(t) { return new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); }
  function fmtTime(t) { return new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }
  function fmtWhen(t) { return fmtDate(t) + ' at ' + fmtTime(t); }
  function waitWords(until) {
    var mins = Math.max(1, Math.ceil((until - now()) / 60000));
    var span = mins < 60 ? mins + (mins === 1 ? ' minute' : ' minutes') : Math.ceil(mins / 60) + (Math.ceil(mins / 60) === 1 ? ' hour' : ' hours');
    return 'Too many tries. You can try again in ' + span + ', at ' + fmtTime(until) + '.';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  // ---- Sheets ---------------------------------------------------------------------------------------------------
  var DARK = '--vdg-bg:#16161f;--vdg-fg:#ececf2;--vdg-muted:#a3a3b8;--vdg-line:rgba(255,255,255,.16);--vdg-box:#20202b;--vdg-accent:#00c9a4;--vdg-accent-fg:#06140f;--vdg-danger:#ff7b7b;--vdg-danger-fg:#1a0505';
  var LIGHT = '--vdg-bg:#fff;--vdg-fg:#16161f;--vdg-muted:#55556a;--vdg-line:rgba(0,0,0,.16);--vdg-box:#f3f3f7;--vdg-accent:#00806a;--vdg-accent-fg:#fff;--vdg-danger:#b3261e;--vdg-danger-fg:#fff';
  var CSS = '.vdg-back{position:fixed;inset:0;z-index:2147483100;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center}' +
    '@media (min-width:600px){.vdg-back{align-items:center}}' +
    '.vdg{' + DARK + ';box-sizing:border-box;width:100%;max-width:560px;max-height:100%;overflow:auto;background:var(--vdg-bg);color:var(--vdg-fg);border-radius:18px 18px 0 0;padding:20px 16px calc(20px + env(safe-area-inset-bottom));font-size:16px;line-height:1.5;font-family:inherit;text-align:left}' +
    '@media (min-width:600px){.vdg{border-radius:18px}}' +
    '@media (prefers-color-scheme:light){.vdg{' + LIGHT + '}}' +
    ':root[data-theme="light"] .vdg{' + LIGHT + '}:root[data-theme="dark"] .vdg{' + DARK + '}' +
    '.vdg h2{margin:0 0 6px;font-size:21px;line-height:1.3}.vdg h3{margin:0 0 4px;font-size:17px}.vdg p{margin:0 0 12px}.vdg .vdg-m{color:var(--vdg-muted);font-size:14px}' +
    '.vdg .vdg-card{background:var(--vdg-box);border:1px solid var(--vdg-line);border-radius:14px;padding:12px 14px;margin:12px 0}' +
    '.vdg label{display:block;font-weight:600;margin:10px 0 6px}' +
    '.vdg input{box-sizing:border-box;width:100%;min-height:52px;font:inherit;font-size:22px;letter-spacing:.3em;color:inherit;background:var(--vdg-box);border:1px solid var(--vdg-line);border-radius:12px;padding:8px 12px}' +
    '.vdg input:disabled{opacity:.5}' +
    '.vdg .vdg-row{display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;margin-top:14px}.vdg .vdg-row.vdg-start{justify-content:flex-start}' +
    '.vdg button{font:inherit;font-weight:600;border-radius:12px;padding:11px 18px;min-height:48px;border:1px solid var(--vdg-line);background:transparent;color:inherit;cursor:pointer}' +
    '.vdg button.vdg-primary{background:var(--vdg-accent);border-color:transparent;color:var(--vdg-accent-fg)}' +
    '.vdg button.vdg-danger{background:var(--vdg-danger);border-color:transparent;color:var(--vdg-danger-fg)}' +
    '.vdg button:disabled{opacity:.5;cursor:default}' +
    '.vdg button:focus-visible,.vdg input:focus-visible,.vdg h2:focus-visible{outline:2px solid var(--vdg-accent);outline-offset:2px}' +
    '.vdg .vdg-status{min-height:1.5em;margin:10px 0 0}.vdg .vdg-status.vdg-bad{color:var(--vdg-danger);font-weight:600}' +
    '.vdg ul{list-style:none;margin:8px 0;padding:0}.vdg li{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;justify-content:space-between;padding:10px 0;border-top:1px solid var(--vdg-line)}' +
    '.vdg li:first-child{border-top:0}.vdg li .vdg-what{flex:1 1 200px;min-width:0;overflow-wrap:anywhere}.vdg li .vdg-what b{display:block}';

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }
  function button(text, cls) { return el('button', { type: 'button', class: cls || null }, text); }
  var stack = [], uid = 0;
  var FOCUSABLE = 'button:not([disabled]),input:not([disabled]),[href],[tabindex]:not([tabindex="-1"])';

  function onKey(e) {
    var top = stack[stack.length - 1];
    if (!top) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); top.close(top.cancelValue); return; }
    if (e.key === 'Tab') { // keep focus inside the sheet on top
      var f = Array.prototype.slice.call(top.box.querySelectorAll(FOCUSABLE));
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (!top.box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }

  /**
   * Opens a sheet on top of everything. build(s) fills s.box; s.close(value) closes it. Resolves with the value
   * (cancelValue on Escape, Back or a tap outside).
   */
  function openSheet(title, kind, build, cancelValue) {
    if (!document.getElementById('vdg-css')) { var st = el('style', { id: 'vdg-css' }); st.textContent = CSS; document.head.appendChild(st); }
    return new Promise(function (resolve) {
      var id = 'vdg-t' + (++uid);
      var back = el('div', { class: 'vdg-back', 'data-vdg': kind });
      var box = el('div', { class: 'vdg', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id });
      var h = el('h2', { id: id, tabindex: '-1' }, title);
      box.appendChild(h);
      back.appendChild(box);
      var s = { box: box, title: h, back: back, cancelValue: cancelValue, last: document.activeElement, timers: [], closed: false };
      s.close = function (v) {
        if (s.closed) return;
        s.closed = true;
        s.timers.forEach(clearInterval);
        var i = stack.indexOf(s);
        if (i >= 0) stack.splice(i, 1);
        if (!stack.length) document.removeEventListener('keydown', onKey, true);
        back.remove();
        if (s.last && s.last.focus && document.contains(s.last)) s.last.focus();
        resolve(v);
      };
      back.addEventListener('click', function (e) { if (e.target === back) s.close(cancelValue); });
      if (!stack.length) document.addEventListener('keydown', onKey, true);
      stack.push(s);
      document.body.appendChild(back);
      build(s);
      var first = box.querySelector('input:not([disabled])');
      (first || h).focus();
    });
  }
  function statusLine(box) { var p = el('p', { class: 'vdg-status', role: 'status', 'aria-live': 'polite' }); box.appendChild(p); return p; }
  function say(p, text, bad) {
    text = text || '';
    if (p.textContent === text && p.classList.contains('vdg-bad') === !!bad) return; // the same words aren't read out again
    p.textContent = text;
    p.className = 'vdg-status' + (bad ? ' vdg-bad' : '');
    p.setAttribute('role', bad ? 'alert' : 'status');
  }
  function pinInput(id, label, box) {
    box.appendChild(el('label', { for: id }, label));
    var i = el('input', { id: id, type: 'password', inputmode: 'numeric', pattern: '[0-9]*', autocomplete: 'off', maxlength: '8', spellcheck: 'false', 'aria-describedby': null });
    box.appendChild(i);
    return i;
  }
  function digits(i) { return String(i.value || '').replace(/\s/g, ''); }

  function confirmSheet(title, text, yes, danger) {
    return openSheet(title, 'confirm', function (s) {
      s.box.appendChild(el('p', null, text));
      var row = el('div', { class: 'vdg-row' }), no = button('Cancel'), ok = button(yes, danger ? 'vdg-danger' : 'vdg-primary');
      row.appendChild(no); row.appendChild(ok); s.box.appendChild(row);
      no.onclick = function () { s.close(false); };
      ok.onclick = function () { s.close(true); };
    }, false);
  }

  /** Asks for the PIN. Resolves true on the right PIN, false on Cancel. */
  function askPin(o) {
    return openSheet(o.title || 'Enter the delete PIN', 'pin', function (s) {
      s.box.appendChild(el('p', null, o.text));
      var fu = forgotUntil();
      if (fu && o.showWait) s.box.appendChild(el('p', { class: 'vdg-m' }, 'Someone tapped "Forgot the PIN?" on this ' + where() + '. The PIN turns off by itself on ' + fmtWhen(fu) + '. Entering it stops that.'));
      var form = el('form', { novalidate: 'novalidate' });
      var input = pinInput('vdg-pin-' + uid, 'PIN', form);
      var st = statusLine(form);
      var row = el('div', { class: 'vdg-row' }), no = button('Cancel'), ok = el('button', { type: 'submit', class: o.danger === false ? 'vdg-primary' : 'vdg-danger' }, o.action || 'Delete');
      row.appendChild(no); row.appendChild(ok); form.appendChild(row); s.box.appendChild(form);
      var busy = false, wasLocked = false;
      function paintLock() {
        var u = lockedUntil();
        if (u) { input.disabled = true; ok.disabled = true; say(st, waitWords(u), true); wasLocked = true; }
        else if (wasLocked) {
          wasLocked = false;
          if (!busy) { input.disabled = false; ok.disabled = false; }
          say(st, 'You can try the PIN again.');
          input.focus();
        }
      }
      paintLock();
      s.timers.push(setInterval(paintLock, 1000));
      no.onclick = function () { s.close(false); };
      form.onsubmit = function (e) {
        e.preventDefault();
        if (busy || lockedUntil()) return;
        var pin = digits(input);
        if (!pin) { say(st, 'Type the PIN first.', true); input.focus(); return; }
        busy = true; input.disabled = true; ok.disabled = true; say(st, 'Checking…');
        checkPin(pin).then(function (r) {
          busy = false;
          if (r === 'ok') { s.close(true); return; }
          input.value = '';
          if (r === 'locked') { paintLock(); return; }
          var left = triesLeft();
          input.disabled = false; ok.disabled = false;
          say(st, "That PIN isn't right. " + (left === 1 ? '1 more try' : left + ' more tries') + ' before a short wait.', true);
          input.focus();
        }, function (err) {
          busy = false; input.disabled = false; ok.disabled = false;
          say(st, (err && err.message) || "Couldn't check the PIN.", true);
        });
      };
    }, false);
  }

  /** Asks for a new PIN twice and saves it. Resolves true once it's saved. */
  function newPinSheet(title) {
    return openSheet(title, 'set-pin', function (s) {
      s.box.appendChild(el('p', null, 'The PIN is asked before anything in ' + cfg.name + ' is deleted. Pick 4 to 8 numbers that others who use this ' + where() + ' don\'t know.'));
      s.box.appendChild(el('p', { class: 'vdg-m' }, 'If you forget it, nothing is lost: it turns off by itself 24 hours after you tap "Forgot the PIN?", and Recently deleted keeps what you delete for 30 days.'));
      var form = el('form', { novalidate: 'novalidate' });
      var a = pinInput('vdg-new-' + uid, 'New PIN (4 to 8 numbers)', form);
      var b = pinInput('vdg-again-' + uid, 'Type it again', form);
      var st = statusLine(form);
      var row = el('div', { class: 'vdg-row' }), no = button('Cancel'), ok = el('button', { type: 'submit', class: 'vdg-primary' }, 'Save the PIN');
      row.appendChild(no); row.appendChild(ok); form.appendChild(row); s.box.appendChild(form);
      if (!subtle()) { say(st, "This browser can't keep a PIN safely, so a PIN can't be set here.", true); ok.disabled = true; }
      no.onclick = function () { s.close(false); };
      form.onsubmit = function (e) {
        e.preventDefault();
        if (ok.disabled) return;
        var p1 = digits(a), p2 = digits(b);
        if (!PIN_RE.test(p1)) { say(st, 'A PIN is 4 to 8 numbers.', true); a.focus(); return; }
        if (p1 !== p2) { say(st, "The two PINs don't match. Please type them again.", true); b.value = ''; b.focus(); return; }
        ok.disabled = true; say(st, 'Saving…');
        savePin(p1).then(function () { s.close(true); }, function () { ok.disabled = false; say(st, "Couldn't save the PIN on this " + where() + ". Its storage may be full.", true); });
      };
    }, false);
  }

  // ---- What apps call --------------------------------------------------------------------------------------------
  var asking = null;
  function allow(o) {
    tick();
    if (!pinRecord()) return Promise.resolve(true);
    if (asking) return Promise.resolve(false); // one PIN sheet at a time (a second tap on Delete)
    var what = o && o.what ? String(o.what) : 'this';
    asking = askPin({ title: 'Enter the delete PIN', text: 'To delete ' + what + ', enter the delete PIN.', action: (o && o.action) || 'Delete', showWait: true });
    return asking.then(function (ok) { asking = null; return ok; });
  }

  function openTrash() {
    tick();
    var open = document.querySelector('.vdg-back[data-vdg="trash"]');
    if (open) return Promise.resolve();
    return openSheet('Recently deleted', 'trash', function (s) {
      s.box.appendChild(el('p', { class: 'vdg-m' }, 'What you delete in ' + cfg.name + ' stays here for 30 days, on this ' + where() + ' only. Then it\'s removed for good.'));
      var holder = el('div'), st = statusLine(s.box), row = el('div', { class: 'vdg-row' });
      s.box.insertBefore(holder, st);
      var empty = button('Empty now'), close = button('Close', 'vdg-primary');
      row.appendChild(empty); row.appendChild(close); s.box.appendChild(row);
      close.onclick = function () { s.close(); };
      function paint() {
        var items = list();
        holder.textContent = '';
        empty.hidden = !items.length;
        if (!items.length) { holder.appendChild(el('p', null, 'Nothing here. Things you delete will show up here for 30 days.')); return; }
        var ul = el('ul', { 'aria-label': 'Recently deleted' });
        items.forEach(function (it) {
          var days = Math.max(0, Math.floor((now() - it.at) / DAY));
          var li = el('li'), what = el('div', { class: 'vdg-what' });
          what.appendChild(el('b', null, it.label));
          what.appendChild(el('span', { class: 'vdg-m' }, (days === 0 ? 'Deleted today' : 'Deleted ' + plural(days, 'day', 'days') + ' ago') + ', kept until ' + fmtDate(it.at + KEEP_DAYS * DAY)));
          var bring = button('Bring back');
          bring.setAttribute('aria-label', 'Bring back ' + it.label);
          bring.onclick = function () {
            bring.disabled = true;
            say(st, 'Bringing it back…');
            var p;
            try { p = Promise.resolve(cfg.restore ? cfg.restore(copy(it)) : false); } catch (err) { p = Promise.resolve(false); }
            p.then(function (ok) { return ok === true; }, function () { return false; }).then(function (ok) {
              if (ok) { try { remove(it.id); } catch (e) { /* it's back; the copy goes on its own after 30 days */ } paint(); say(st, 'Brought back: ' + it.label + '.'); s.title.focus(); }
              else { bring.disabled = false; say(st, "Couldn't bring that back. It's still here, so nothing is lost.", true); }
            });
          };
          li.appendChild(what); li.appendChild(bring); ul.appendChild(li);
        });
        holder.appendChild(ul);
      }
      empty.onclick = function () {
        var n = list().length;
        var gate = pinRecord() ? askPin({ text: 'To empty Recently deleted, enter the delete PIN.', action: 'Continue', danger: false, showWait: true }) : Promise.resolve(true);
        gate.then(function (ok) {
          if (!ok) return false;
          return confirmSheet('Empty Recently deleted?', 'The ' + plural(n, 'thing', 'things') + ' in it will be gone for good. This can\'t be undone.', 'Empty now', true);
        }).then(function (yes) {
          if (!yes) return;
          try { emptyTrash(); say(st, 'Recently deleted is empty.'); } catch (e) { say(st, "Couldn't empty it on this " + where() + ".", true); }
          paint();
          s.title.focus();
        });
      };
      paint();
    }, undefined);
  }

  function openSettings() {
    tick();
    if (document.querySelector('.vdg-back[data-vdg="settings"]')) return Promise.resolve();
    return openSheet('Delete protection', 'settings', function (s) {
      s.box.appendChild(el('p', null, 'Two things keep what\'s deleted in ' + cfg.name + ' safe, on this ' + where() + ' only: an optional PIN asked before anything is deleted, and Recently deleted, which keeps what you delete for 30 days so you can bring it back.'));
      var holder = el('div'), st = statusLine(s.box), row = el('div', { class: 'vdg-row' }), close = button('Close', 'vdg-primary');
      s.box.insertBefore(holder, st);
      row.appendChild(close); s.box.appendChild(row);
      close.onclick = function () { s.close(); };
      function after(p, done) { p.then(function (r) { paint(); if (r && done) say(st, done); s.title.focus(); }); }
      function paint() {
        var info = status();
        holder.textContent = '';
        var pin = el('div', { class: 'vdg-card' });
        pin.appendChild(el('h3', null, 'Delete PIN'));
        var btns = el('div', { class: 'vdg-row vdg-start' });
        if (!info.pin) {
          pin.appendChild(el('p', null, 'Off. Anyone using this ' + where() + ' can delete things in ' + cfg.name + '.'));
          var set = button('Set a PIN', 'vdg-primary');
          set.onclick = function () { after(newPinSheet('Set a delete PIN'), 'The delete PIN is on.'); };
          btns.appendChild(set);
        } else {
          pin.appendChild(el('p', null, 'On. It\'s asked before anything is deleted.'));
          if (info.lockedUntil) pin.appendChild(el('p', { class: 'vdg-m' }, waitWords(info.lockedUntil)));
          var change = button('Change the PIN'), off = button('Turn off the PIN');
          change.onclick = function () {
            after(askPin({ title: 'Enter your current PIN', text: 'To change the delete PIN, enter the one you have now.', action: 'Next', danger: false }).then(function (ok) {
              return ok ? newPinSheet('Pick a new PIN') : false;
            }), 'The delete PIN is changed.');
          };
          off.onclick = function () {
            after(askPin({ title: 'Enter your current PIN', text: 'To turn off the delete PIN, enter it.', action: 'Turn it off', danger: false }).then(function (ok) {
              if (ok) { ok = writeQuiet('pin', null); writeQuiet('tries', null); writeQuiet('forgot', null); }
              return ok;
            }), 'The delete PIN is off.');
          };
          btns.appendChild(change); btns.appendChild(off);
          if (info.forgotUntil) {
            pin.appendChild(el('p', { class: 'vdg-m', 'data-vdg-wait': '1' }, 'Forgot the PIN: it turns off by itself on ' + fmtWhen(info.forgotUntil) + '. Until then it\'s still asked before anything is deleted. If you remember it, enter it to stop the wait.'));
            var remember = button('I remember it');
            remember.onclick = function () {
              after(askPin({ title: 'Enter the PIN', text: 'Enter the delete PIN to stop the wait and keep it.', action: 'Keep my PIN', danger: false }).then(function (ok) {
                if (ok) writeQuiet('forgot', null);
                return ok;
              }), 'The wait is stopped. The PIN stays on.');
            };
            btns.appendChild(remember);
          } else {
            var forgot = button('Forgot the PIN?');
            forgot.onclick = function () {
              var until = now() + FORGOT_WAIT;
              after(confirmSheet('Forgot the PIN?', 'The PIN will turn off by itself in 24 hours, on ' + fmtWhen(until) + '. Until then it\'s still asked before anything is deleted. Nothing you delete is lost: Recently deleted keeps it for 30 days.', 'Start the 24-hour wait').then(function (yes) {
                return yes && writeQuiet('forgot', { until: now() + FORGOT_WAIT });
              }), 'The 24-hour wait has started.');
            };
            btns.appendChild(forgot);
          }
        }
        pin.appendChild(btns);
        holder.appendChild(pin);
        var tr = el('div', { class: 'vdg-card' });
        tr.appendChild(el('h3', null, 'Recently deleted'));
        tr.appendChild(el('p', null, (info.kept ? plural(info.kept, 'thing', 'things') + ' kept.' : 'Nothing kept right now.') + ' Each stays for 30 days, then it\'s removed for good.'));
        var open = button('Open Recently deleted'), r2 = el('div', { class: 'vdg-row vdg-start' });
        open.onclick = function () { openTrash().then(function () { paint(); }); };
        r2.appendChild(open); tr.appendChild(r2);
        holder.appendChild(tr);
      }
      paint();
    }, undefined);
  }

  /** For the app's Back button: closes the delete-protection sheet on top. True when it closed one. */
  function back() {
    var top = stack[stack.length - 1];
    if (!top) return false;
    top.close(top.cancelValue);
    return true;
  }

  function init(options) {
    if (!options || !options.app || !options.name) throw new Error('VictisDeleteGuard.init needs app (repo name) and name');
    if (options.store && (typeof options.store.get !== 'function' || typeof options.store.set !== 'function')) throw new Error('VictisDeleteGuard store needs get(key) and set(key, value)');
    if (options.device != null && options.device !== 'phone' && options.device !== 'device') throw new Error("VictisDeleteGuard device is 'phone' or 'device'");
    cfg = { app: String(options.app), name: String(options.name), restore: typeof options.restore === 'function' ? options.restore : null, store: options.store || null, device: options.device || null };
    tick();
    return api;
  }

  var api = {
    init: init, allow: allow, keep: keep, list: list, remove: remove, openTrash: openTrash, openSettings: openSettings,
    hasPin: hasPin, status: status, back: back, isOpen: function () { return stack.length > 0; },
    device: where, KEEP_DAYS: KEEP_DAYS, ITERATIONS: ITERATIONS,
  };
  /** The storage-full sentence, saying "phone" or "device" as it is right now. */
  Object.defineProperty(api, 'NOT_KEPT', { enumerable: true, get: notKept });
  root.VictisDeleteGuard = api;
})(typeof window !== 'undefined' ? window : this);
