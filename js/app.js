// Bus Life: the screens.
import * as S from './schedule.js';
import { loadFeed, listFeeds, deleteFeed, loadSettings, saveSettings, askToKeep, spaceInfo, listRemovedFeeds, markFeedRemoved, unmarkFeedRemoved, purgeRemovedFeed } from './store.js';
import { CATALOG_PAGE, CATALOG_ZIP, MIN_FEEDS, catalogRow, finishCatalog, isScheduleEntry, validCatalog } from './catalog.js';

const VERSION = '1.0.0';
const REFRESH_MS = 20000;
const $app = document.getElementById('app');
const $tabs = document.getElementById('tabs');

const state = {
  feeds: new Map(), // id -> feed
  metas: [],
  settings: loadSettings(),
  stack: [{ view: 'home' }],
  tab: 'home',
  catalog: null,
  catalogMade: '', // date of the agency list in use, YYYY-MM-DD
  timer: 0,
  busy: false,
};

// ---------- small helpers ----------
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const use24 = () => {
  const v = state.settings.use24;
  if (v === true || v === false) return v;
  try { return !new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12; } catch { return false; }
};
const clock = (secs) => S.fmtClock(secs, use24());
const save = () => saveSettings(state.settings);
const usesMiles = () => /^en-(US|GB|LR|MM)$/i.test(navigator.language || '') ;

function fmtDist(m) {
  if (usesMiles()) {
    const ft = m * 3.28084;
    return ft < 1000 ? Math.round(ft / 10) * 10 + ' ft' : (m / 1609.34).toFixed(1) + ' mi';
  }
  return m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1) + ' km';
}

function fmtBytes(n) {
  if (!(n > 0)) return '';
  if (n < 1e6) return Math.max(1, Math.round(n / 1e3)) + ' KB';
  return (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + ' MB';
}

function contrast(hex) {
  const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '000000' : 'FFFFFF';
}

function badge(feed, r, small) {
  const bg = feed.routes.color[r];
  const fg = feed.routes.text[r] || (bg ? contrast(bg) : '');
  const style = bg ? ` style="background:#${bg};color:#${fg}"` : '';
  return `<span class="badge${small ? ' sm' : ''}"${style} aria-label="${esc(S.routeMode(feed, r) + ' ' + S.routeLabel(feed, r))}">${esc(S.routeLabel(feed, r))}</span>`;
}

function stopIndex(feed, stopId) {
  if (!feed._stopIx) {
    feed._stopIx = new Map();
    feed.stops.id.forEach((id, i) => feed._stopIx.set(id, i));
  }
  const i = feed._stopIx.get(stopId);
  return i === undefined ? -1 : i;
}

function toast(msg, action, onAction) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
  if (action) t.querySelector('button').onclick = () => { t.remove(); onAction(); };
  t.addEventListener('click', (ev) => { if (!ev.target.closest('button')) t.remove(); });
  document.body.appendChild(t);
  setTimeout(() => t.remove(), action ? 6000 : 3000);
}

// ---------- Delete protection (js/victis-delete-guard.js, the _kits/delete-guard kit) ----------
// Derek, 2026-12-08: "Add it to all apps". Before anything is deleted: the delete PIN when one is set, then a copy in
// Recently deleted for 30 days, on this device only. If the copy can't be kept, nothing is deleted. A removed
// timetable is too big for Recently deleted's own storage: it stays in IndexedDB, marked as removed (store.js), while
// Recently deleted holds its entry, and is deleted for good once that entry is gone (after 30 days, or Empty now).
function G() { return window.VictisDeleteGuard || null; }
/**
 * Asks the delete PIN (when one is set), then keeps `payload` in Recently deleted. Resolves { id } when the delete
 * may go ahead (id is the Recently deleted copy, or null when nothing needed keeping), or null when it mustn't.
 */
function guardDelete(what, kind, label, payload, action) {
  const g = G();
  if (!g) return Promise.resolve({ id: null });
  return g.allow({ what, action }).then((ok) => {
    if (!ok) return null;
    if (!kind) return { id: null };
    try { return { id: g.keep({ kind, label, data: payload }) }; } catch (err) { toast(err.message); return null; }
  });
}
/** Drops a Recently deleted copy when the delete didn't happen after all (or Undo put it back). */
function unkeep(gd) { const g = G(); if (g && gd && gd.id) { try { g.remove(gd.id); } catch { /* it goes on its own after 30 days */ } } }
const where = () => (isNative() ? 'phone' : 'device');
const guardSentence = () => `Delete protection: an optional PIN before anything is deleted, and Recently deleted keeps what you delete for 30 days, on this ${where()} only.`;
function favLabel(f) {
  const feed = state.feeds.get(f.feed);
  return ('My stop: ' + (f.name || f.stop) + (feed && state.feeds.size > 1 ? ' (' + feed.meta.name + ')' : '')).slice(0, 200);
}
/** Brings back one thing from Recently deleted. True once it's back (then it leaves Recently deleted). */
async function restoreDeleted(item) {
  const x = item.data || {};
  try {
    if (item.kind === 'stop') {
      const f = x.fav;
      if (!f || typeof f.feed !== 'string' || typeof f.stop !== 'string') return false;
      const favs = state.settings.favorites;
      if (!favs.some((y) => y.feed === f.feed && y.stop === f.stop)) {
        const back = { feed: f.feed, stop: f.stop, name: String(f.name || '') };
        favs.splice(Math.min(Math.max(0, +x.at || 0), favs.length), 0, back);
        if (!save()) { favs.splice(favs.indexOf(back), 1); toast('Couldn\'t save on this device. Is its storage full?'); return false; }
      }
    } else if (item.kind === 'timetable') {
      if (typeof x.id !== 'string') return false;
      const r = await unmarkFeedRemoved(x.id, x.deletedAt);
      if (r === 'gone') { toast('That timetable isn\'t on this device any more. Get it again from More.'); return false; }
      if (!state.feeds.has(x.id)) {
        const feed = await loadFeed(x.id);
        if (!feed || !feed.byStop) return false;
        state.feeds.set(x.id, feed);
      }
    } else return false;
  } catch (err) { toast(err.message); return false; }
  if (!document.querySelector('.sheet-back')) rerenderKeepingScroll();
  return true;
}
/** Deletes for good the removed timetables Recently deleted no longer holds (30 days passed, or Empty now). */
async function purgeRemoved() {
  const g = G();
  if (!g) return;
  let held, removed;
  try { held = new Set(g.list().filter((it) => it.kind === 'timetable' && it.data).map((it) => it.data.id + '\n' + it.data.deletedAt)); } catch { return; }
  try { removed = await listRemovedFeeds(); } catch { return; }
  for (const m of removed) {
    if (held.has(m.id + '\n' + m.deletedAt)) continue;
    try { await purgeRemovedFeed(m.id, m.deletedAt); } catch { /* tried again next time */ }
  }
}
function afterGuardSheet() {
  if (!document.querySelector('.sheet-back') && (top().view === 'more' || top().view === 'home')) rerenderKeepingScroll();
  purgeRemoved();
}
function guardCard() {
  const gs = G() ? G().status() : null;
  if (!gs) return '';
  return `<div class="card" id="guard-card">
      <h2>Delete protection</h2>
      <p class="small">An optional PIN before anything is deleted, and Recently deleted keeps what you delete for 30 days, on this ${where()} only.</p>
      <p class="small muted">${gs.pin ? 'Delete PIN is on.' : 'Delete PIN is off.'} ${gs.kept ? (gs.kept === 1 ? '1 thing' : gs.kept + ' things') + ' in Recently deleted.' : 'Nothing in Recently deleted.'}</p>
      <button type="button" class="btn" data-act="guard-settings">Delete protection</button>
      <button type="button" class="btn" data-act="guard-trash">Recently deleted</button>
    </div>`;
}

function applyLook() {
  const r = document.documentElement;
  r.dataset.theme = state.settings.theme || 'auto';
  r.dataset.text = state.settings.text || 'normal';
}

// ---------- navigation ----------
const top = () => state.stack[state.stack.length - 1];

function go(screen) {
  state.stack.push(screen);
  try { history.pushState({ depth: state.stack.length }, ''); } catch { /* ignore */ }
  render();
  window.scrollTo(0, 0);
}

function back() {
  if (closeSheet()) return true;
  if (state.stack.length > 1) {
    state.stack.pop();
    render();
    return true;
  }
  return false;
}

function setTab(tab) {
  state.tab = tab;
  state.stack = [{ view: tab }];
  render();
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', () => {
  if (!back()) { /* at the root: let the browser leave */ }
});

// Android back button (see android-app/web-extra/victis-android.js).
window.__busLifeBack = () => {
  // The Report a bug screen sits on top of everything: Back closes it first (it closes on Escape).
  if (document.querySelector('.vrb-back')) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return true; }
  // So do the Delete protection sheets (the PIN, Recently deleted): Back closes the one on top.
  if (G() && G().back()) return true;
  if (document.querySelector('.sheet-back')) { closeSheet(); return true; }
  if (state.stack.length > 1) { history.back(); return true; }
  if (state.tab !== 'home') { setTab('home'); return true; }
  return false;
};

$tabs.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) setTab(b.dataset.tab);
});

// ---------- sheets (pop-ups) ----------
let sheetOnClose = null;
function openSheet(html, onClose) {
  closeSheet();
  const back = document.createElement('div');
  back.className = 'sheet-back';
  back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  back.addEventListener('click', (e) => { if (e.target === back && !state.busy) closeSheet(); });
  document.body.appendChild(back);
  sheetOnClose = onClose || null;
  const h = back.querySelector('h2');
  if (h) { h.tabIndex = -1; h.focus(); }
  return back.querySelector('.sheet');
}

function closeSheet() {
  const s = document.querySelector('.sheet-back');
  if (!s) return false;
  if (state.busy) return true; // a download or import is running
  s.remove();
  if (sheetOnClose) { const f = sheetOnClose; sheetOnClose = null; f(); }
  return true;
}

// ---------- rendering ----------
// The first screen (the welcome, then Stops) ends with this plain link. The phone's browser opens it; nothing is fetched.
const CREATED_BY = '<p class="made-by"><a href="https://victis.systems" target="_blank" rel="noopener noreferrer">Created by Victis Systems</a></p>';
function render() {
  clearInterval(state.timer);
  applyLook();
  const scr = top();
  const hasFeeds = state.feeds.size > 0;
  $tabs.hidden = !hasFeeds;
  $tabs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === state.tab ? 'page' : 'false'));
  let html = '';
  try {
    switch (scr.view) {
      case 'home': html = (hasFeeds ? viewHome() : viewWelcome()) + CREATED_BY; break;
      case 'routes': html = viewRoutes(); break;
      case 'more': html = viewMore(); break;
      case 'stop': html = viewStop(scr); break;
      case 'trip': html = viewTrip(scr); break;
      case 'route': html = viewRoute(scr); break;
      case 'near': html = viewNear(scr); break;
      case 'get': html = viewGet(scr); break;
      default: html = viewHome();
    }
  } catch (e) {
    console.error(e);
    html = header('Something went wrong', true) + `<main><div class="card"><p>This screen couldn't open. Go back and try again.</p><p class="note">${esc(e.message)}</p></div></main>`;
  }
  $app.innerHTML = html;
  bind(scr);
  if (scr.view === 'more' && !state.catalog) loadCatalog().then(() => { if (top() === scr && !document.querySelector('.sheet-back')) rerenderKeepingScroll(); });
  const live = scr.view === 'home' || scr.view === 'stop' || scr.view === 'near';
  if (live) state.timer = setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('.sheet-back') && !isTyping()) rerenderKeepingScroll(); }, REFRESH_MS);
}

function isTyping() {
  const a = document.activeElement;
  return a && (a.tagName === 'INPUT' || a.tagName === 'SELECT');
}

function rerenderKeepingScroll() {
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !document.querySelector('.sheet-back') && !isTyping()) rerenderKeepingScroll();
});

function header(title, withBack, extra = '', sub = '') {
  return `<header class="top">${withBack ? '<button type="button" class="iconbtn" data-act="back" aria-label="Back">←</button>' : ''}<h1>${esc(title)}${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</h1>${extra}</header>`;
}

// ---------- Welcome ----------
function viewWelcome() {
  return `${header('Bus Life')}
  <main>
    <div class="card">
      <p class="big">When is my bus?</p>
      <p>Bus Life shows the next buses at your stop and the full day's timetable, even with no signal.</p>
      <p>To start, get your city's timetable once. After that, everything works offline.</p>
      <button type="button" class="btn primary" data-act="get">Find my bus system</button>
      <button type="button" class="btn" data-act="pickfile">I have the timetable file</button>
    </div>
    <div class="card small muted">
      <p>No account, no ads, no tracking. Your stops stay on this device.</p>
      <p>Times come from each transit agency's published timetable. They are scheduled times, not live bus tracking.</p>
      <button type="button" class="btn" data-act="reportbug">Report a bug</button>
      ${G() && G().status().kept ? '<button type="button" class="btn" data-act="guard-trash">Recently deleted</button>' : ''}
    </div>
  </main>`;
}

// ---------- Home: favorites, search, near me ----------
function feedWarnings() {
  const out = [];
  for (const feed of state.feeds.values()) {
    const now = S.localNow(feed.meta.tz);
    const end = feed.meta.end;
    if (!end) continue;
    const left = S.daysBetween(now.date, end);
    if (left < 0) out.push(`<div class="banner bad" role="alert"><strong>${esc(feed.meta.name)}:</strong> this timetable ended on ${esc(S.fmtDate(end))}, so times may be wrong. Get the new one when you have Wi-Fi. <button type="button" class="btn" data-act="update" data-feed="${esc(feed.id)}" style="margin-top:.5rem">Get the new timetable</button></div>`);
    else if (left <= 7) out.push(`<div class="banner"><strong>${esc(feed.meta.name)}:</strong> this timetable ends ${left === 0 ? 'today' : 'on ' + esc(S.fmtDate(end))}. Get the new one when you have Wi-Fi. <button type="button" class="btn" data-act="update" data-feed="${esc(feed.id)}" style="margin-top:.5rem">Get the new timetable</button></div>`);
  }
  return out.join('');
}

function miniBoard(feed, s) {
  const now = S.localNow(feed.meta.tz);
  const deps = S.nextDepartures(feed, S.stopGroup(feed, s), now, { limit: 12, horizon: 3 * 3600 });
  const groups = S.groupByLine(feed, deps, 2).slice(0, 3);
  if (!groups.length) return '<span class="meta">No buses in the next 3 hours</span>';
  return groups.map((g) => {
    const d = g.deps[0];
    const mins = S.fmtUntil(d.at - now.secs);
    return `<span class="meta">${badge(feed, g.route, true)} ${esc(g.head)} · <strong>${esc(mins)}</strong></span>`;
  }).join('');
}

function viewHome() {
  const favs = state.settings.favorites.filter((f) => state.feeds.has(f.feed));
  const recent = state.settings.recent.filter((r) => state.feeds.has(r.feed) && !favs.some((f) => f.feed === r.feed && f.stop === r.stop)).slice(0, 5);
  const favHtml = favs.length ? `<div class="card"><h2>My stops</h2><ul class="list">${favs.map((f) => {
    const feed = state.feeds.get(f.feed);
    const s = stopIndex(feed, f.stop);
    if (s < 0) return `<li><button type="button" class="tap" data-act="unfav" data-feed="${esc(f.feed)}" data-stop="${esc(f.stop)}"><span class="grow"><span class="title">${esc(f.name)}</span><span class="meta">This stop isn't in the new timetable. Tap to remove it.</span></span></button></li>`;
    return `<li><button type="button" class="tap" data-act="stop" data-feed="${esc(f.feed)}" data-s="${s}"><span class="grow"><span class="title">${esc(feed.stops.name[s])}</span>${miniBoard(feed, s)}</span><span class="chev" aria-hidden="true">›</span></button></li>`;
  }).join('')}</ul></div>` : `<div class="card"><h2>My stops</h2><p class="muted">Find your stop below and tap ☆ to keep it here.</p></div>`;
  const recentHtml = recent.length ? `<div class="card"><h2>Recently viewed</h2><ul class="list">${recent.map((r) => {
    const feed = state.feeds.get(r.feed);
    const s = stopIndex(feed, r.stop);
    if (s < 0) return '';
    return `<li><button type="button" class="tap" data-act="stop" data-feed="${esc(r.feed)}" data-s="${s}"><span class="grow"><span class="title">${esc(feed.stops.name[s])}</span>${stopMeta(feed, s)}</span><span class="chev" aria-hidden="true">›</span></button></li>`;
  }).join('')}</ul></div>` : '';
  return `${header('Bus Life')}
  <main>
    ${feedWarnings()}
    <div class="wide-2">
      <div>
        <div class="card">
          <label for="q" class="small muted">Stop name or the number on the stop sign</label>
          <input id="q" type="search" autocomplete="off" enterkeyhint="search" placeholder="Search stops" value="${esc(top().q || '')}">
          <div id="results"></div>
          <button type="button" class="btn" data-act="near" style="margin-top:.6rem">📍 Stops near me</button>
        </div>
        ${favHtml}
      </div>
      <div>${recentHtml}</div>
    </div>
  </main>`;
}

function stopMeta(feed, s) {
  const code = feed.stops.code[s];
  const rs = new Set();
  for (const x of S.stopGroup(feed, s)) for (const r of feed.stops.routes[x] || []) rs.add(r);
  const list = Array.from(rs).sort((a, b) => S.routeLabel(feed, a).localeCompare(S.routeLabel(feed, b), undefined, { numeric: true })).slice(0, 12);
  const many = state.feeds.size > 1 ? `<span class="meta">${esc(feed.meta.name)}</span>` : '';
  return `${code ? `<span class="meta">Stop ${esc(code)}</span>` : ''}${many}<span class="badges">${list.map((r) => badge(feed, r, true)).join('')}</span>`;
}

function searchResults(q) {
  const out = [];
  for (const feed of state.feeds.values()) for (const s of S.searchStops(feed, q, 30)) out.push({ feed, s });
  if (!q.trim()) return '';
  if (!out.length) return `<p class="muted" style="margin:.6rem 0 0">No stops match "${esc(q)}". Try part of the street name.</p>`;
  return `<ul class="list" style="margin-top:.4rem">${out.slice(0, 40).map(({ feed, s }) => `<li><button type="button" class="tap" data-act="stop" data-feed="${esc(feed.id)}" data-s="${s}"><span class="grow"><span class="title">${esc(feed.stops.name[s])}</span>${stopMeta(feed, s)}</span><span class="chev" aria-hidden="true">›</span></button></li>`).join('')}</ul>`;
}

// ---------- Near me ----------
function viewNear(scr) {
  let body;
  if (scr.status === 'asking') body = '<p class="muted">Finding where you are… This uses your phone\'s location only on this device.</p>';
  else if (scr.status === 'error') body = `<p>${esc(scr.error)}</p><button type="button" class="btn" data-act="near-retry">Try again</button>`;
  else if (scr.status === 'done') {
    const rows = [];
    for (const feed of state.feeds.values()) for (const r of S.nearStops(feed, scr.lat, scr.lon, 15)) rows.push({ feed, ...r });
    rows.sort((a, b) => a.d - b.d);
    body = rows.length ? `<ul class="list">${rows.slice(0, 20).map(({ feed, s, d }) => `<li><button type="button" class="tap" data-act="stop" data-feed="${esc(feed.id)}" data-s="${s}"><span class="grow"><span class="title">${esc(feed.stops.name[s])}</span><span class="meta">${esc(fmtDist(d))} away</span>${miniBoard(feed, s)}</span><span class="chev" aria-hidden="true">›</span></button></li>`).join('')}</ul>`
      : '<p>No stops within about a mile of you in your timetables. Search by name instead.</p>';
  } else body = '';
  return `${header('Stops near me', true)}<main><div class="card">${body}</div></main>`;
}

function findMe() {
  const scr = top();
  scr.status = 'asking';
  render();
  if (!navigator.geolocation) { scr.status = 'error'; scr.error = 'This device can\'t share its location. Search by stop name instead.'; render(); return; }
  navigator.geolocation.getCurrentPosition((p) => {
    if (top() !== scr) return;
    scr.status = 'done'; scr.lat = p.coords.latitude; scr.lon = p.coords.longitude; render();
  }, (err) => {
    if (top() !== scr) return;
    scr.status = 'error';
    scr.error = err && err.code === 1 ? 'Location is turned off for Bus Life. You can allow it in your phone\'s settings, or search by stop name.' : 'Couldn\'t find your location. Step outside or near a window, or search by stop name.';
    render();
  }, { enableHighAccuracy: false, timeout: 20000, maximumAge: 120000 });
}

// ---------- Stop ----------
function viewStop(scr) {
  const feed = state.feeds.get(scr.feed);
  if (!feed) return header('Stop', true) + '<main><div class="card">This timetable was removed.</div></main>';
  const s = scr.s;
  const group = S.stopGroup(feed, s);
  const name = feed.stops.name[s];
  const code = feed.stops.code[s];
  const isFav = state.settings.favorites.some((f) => f.feed === feed.id && f.stop === feed.stops.id[s]);
  const star = `<button type="button" class="iconbtn star${isFav ? ' on' : ''}" data-act="fav" aria-pressed="${isFav}" aria-label="${isFav ? 'Remove from My stops' : 'Add to My stops'}">${isFav ? '★' : '☆'}</button>`;
  const mode = scr.mode || 'next';
  const now = S.localNow(feed.meta.tz);
  const routesHere = new Set();
  for (const x of group) for (const r of feed.stops.routes[x] || []) routesHere.add(r);
  const routeArr = Array.from(routesHere).sort((a, b) => S.routeLabel(feed, a).localeCompare(S.routeLabel(feed, b), undefined, { numeric: true }));
  const filter = scr.route == null ? -1 : scr.route;
  const chips = routeArr.length > 1 ? `<div class="chips" role="group" aria-label="Show one route">
      <button type="button" class="chip" data-act="rfilter" data-r="-1" aria-pressed="${filter < 0}">All</button>
      ${routeArr.map((r) => `<button type="button" class="chip" data-act="rfilter" data-r="${r}" aria-pressed="${filter === r}">${esc(S.routeLabel(feed, r))}</button>`).join('')}
    </div>` : '';
  let body = '';
  if (mode === 'next') {
    const deps = S.nextDepartures(feed, group, now, { limit: 60, route: filter });
    const groups = S.groupByLine(feed, deps, 4);
    if (!groups.length) {
      body = `<div class="empty">No buses from this stop in the next week${filter >= 0 ? ' on this route' : ''}.<br>Check the full day timetable, or the transit agency for changes.</div>`;
    } else {
      body = groups.map((g) => {
        const d = g.deps[0];
        const until = d.at - now.secs;
        const dayNote = d.day !== now.date ? dayWord(d.day, now.date) + ' ' : '';
        // Far-off buses (another day, hours away) read better as the day name.
        const mins = d.day !== now.date && until > 6 * 3600 ? dayWord(d.day, now.date) : S.fmtUntil(until);
        const then = g.deps.slice(1).map((x) => clock(x.at) + (x.day !== d.day ? ' (' + dayWord(x.day, now.date) + ')' : '')).join(', ');
        return `<button type="button" class="dep" data-act="trip" data-trip="${d.trip}" data-day="${d.day}">
          ${badge(feed, g.route)}
          <span class="grow" style="flex:1;min-width:0"><span class="head">to ${esc(g.head || 'last stop')}</span>${then ? `<span class="then">then ${esc(then)}</span>` : ''}</span>
          <span class="when"><span class="mins${until < 300 ? ' soon' : ''}">${esc(mins)}</span><span class="clock">${esc(dayNote + clock(d.at))}</span></span>
        </button>`;
      }).join('');
    }
    body = `<div class="card">${body}</div><p class="note">Scheduled times from the timetable, not live tracking. Updates by itself.</p>`;
  } else {
    const date = scr.date || now.date;
    const list = S.dayTimetable(feed, group, date, filter);
    const dayChips = [0, 1, 2].map((n) => {
      const d = S.addDays(now.date, n);
      return `<button type="button" class="chip" data-act="day" data-d="${d}" aria-pressed="${date === d}">${n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : esc(S.fmtDate(d, { weekday: 'short' }))}</button>`;
    }).join('');
    const iso = String(date).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3');
    let rows = '';
    let lastHour = -1;
    for (const d of list) {
      const h = Math.floor((d.time % 86400) / 3600);
      const dayShift = Math.floor(d.time / 86400);
      const hourKey = dayShift * 24 + h;
      if (hourKey !== lastHour) {
        lastHour = hourKey;
        rows += `<div class="hour">${esc(hourWord(h))}${dayShift ? ' (after midnight)' : ''}</div>`;
      }
      const past = date === now.date ? d.time < now.secs : date < now.date;
      rows += `<button type="button" class="tt${past ? ' past' : ''}" data-act="trip" data-trip="${d.trip}" data-day="${d.day}"><span class="t">${esc(clock(d.time))}</span>${badge(feed, d.route, true)}<span>${esc(S.headsign(feed, d.trip, d.pos))}</span></button>`;
    }
    if (!list.length) {
      const outside = feed.meta.end && date > feed.meta.end ? ' This date is after the timetable ends.' : feed.meta.start && date < feed.meta.start ? ' This date is before the timetable starts.' : '';
      rows = `<div class="empty">No buses from this stop on ${esc(S.fmtDate(date))}.${outside}</div>`;
    }
    body = `<div class="chips" role="group" aria-label="Day">${dayChips}</div>
      <div class="field"><label for="pickdate">Or pick a date</label><input type="date" id="pickdate" value="${iso}"></div>
      <div class="card">${rows}</div>`;
  }
  const tzNote = tzDiffers(feed.meta.tz) ? `<p class="note">Times are local time where the bus runs (${esc(feed.meta.tz.replace(/_/g, ' '))}).</p>` : '';
  return `${header(name, true, star, [code ? 'Stop ' + code : '', state.feeds.size > 1 ? feed.meta.name : ''].filter(Boolean).join(' · '))}
  <main>
    <div class="seg" role="group" aria-label="View">
      <button type="button" data-act="mode" data-m="next" aria-pressed="${mode === 'next'}">Next buses</button>
      <button type="button" data-act="mode" data-m="day" aria-pressed="${mode === 'day'}">Full day</button>
    </div>
    ${chips}
    ${body}
    ${tzNote}
  </main>`;
}

function tzDiffers(tz) {
  try {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (here === tz) return false;
    const a = S.localNow(tz), b = S.localNow(here);
    return a.secs !== b.secs || a.date !== b.date;
  } catch { return false; }
}

function dayWord(day, today) {
  const n = S.daysBetween(today, day);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Today';
  return S.fmtDate(day, { weekday: 'short' });
}

function hourWord(h) {
  if (use24()) return String(h).padStart(2, '0') + ':00';
  return (h % 12 === 0 ? 12 : h % 12) + (h < 12 ? ' AM' : ' PM');
}

// ---------- Trip ----------
function viewTrip(scr) {
  const feed = state.feeds.get(scr.feed);
  if (!feed) return header('Trip', true) + '<main><div class="card">This timetable was removed.</div></main>';
  const t = scr.trip;
  const r = feed.trips.route[t];
  const here = scr.here || [];
  const stops = S.tripStops(feed, t, here);
  const now = S.localNow(feed.meta.tz);
  const dayOff = S.daysBetween(now.date, scr.day || now.date);
  const short = feed.trips.short[t];
  const rows = stops.map((x) => {
    const at = dayOff * 86400 + (x.time >= 0 ? x.time : 0);
    const past = x.time >= 0 && at < now.secs;
    return `<button type="button" class="stopline${x.here ? ' here' : ''}${past && !x.here ? ' past' : ''}" data-act="stop" data-feed="${esc(feed.id)}" data-s="${topStop(feed, x.s)}" ${x.here ? 'aria-current="location"' : ''}><span class="dot" aria-hidden="true"></span><span class="t">${x.time >= 0 ? esc(clock(x.time)) : '—'}</span><span>${esc(feed.stops.name[x.s])}</span></button>`;
  }).join('');
  const day = scr.day && scr.day !== now.date ? S.fmtDate(scr.day, { weekday: 'long', month: 'short', day: 'numeric' }) : 'Today';
  return `${header((S.routeMode(feed, r)) + ' ' + S.routeLabel(feed, r) + ' to ' + S.headsign(feed, t), true, '', day + (short ? ' · Trip ' + short : ''))}
  <main>
    <div class="card" style="display:flex;gap:.7rem;align-items:center">${badge(feed, r)}<span>${esc(feed.routes.long[r] || '')}</span></div>
    <div class="card">${rows}</div>
  </main>`;
}

function topStop(feed, s) {
  const p = feed.stops.parent[s];
  return p >= 0 ? p : s;
}

// ---------- Routes ----------
function viewRoutes() {
  const parts = [];
  for (const feed of state.feeds.values()) {
    const list = S.routeList(feed).filter((r) => hasTrips(feed, r));
    parts.push(`<div class="card">${state.feeds.size > 1 ? `<h2>${esc(feed.meta.name)}</h2>` : ''}<ul class="list">${list.map((r) => `<li><button type="button" class="tap" data-act="route" data-feed="${esc(feed.id)}" data-r="${r}">${badge(feed, r)}<span class="grow"><span class="title">${esc(feed.routes.long[r] || S.routeMode(feed, r) + ' ' + S.routeLabel(feed, r))}</span>${feed.routes.desc[r] ? `<span class="meta">${esc(feed.routes.desc[r])}</span>` : ''}</span><span class="chev" aria-hidden="true">›</span></button></li>`).join('')}</ul></div>`);
  }
  return `${header('Routes')}<main><div class="wide-2">${parts.join('')}</div></main>`;
}

function hasTrips(feed, r) {
  if (!feed._routeHas) {
    feed._routeHas = new Uint8Array(feed.routes.id.length);
    for (let t = 0; t < feed.trips.route.length; t++) if (feed.trips.use[t]) feed._routeHas[feed.trips.route[t]] = 1;
  }
  return feed._routeHas[r] === 1;
}

function viewRoute(scr) {
  const feed = state.feeds.get(scr.feed);
  if (!feed) return header('Route', true) + '<main><div class="card">This timetable was removed.</div></main>';
  const r = scr.r;
  const pats = S.routePatterns(feed, r);
  const pi = Math.min(scr.p || 0, Math.max(0, pats.length - 1));
  const pat = pats[pi];
  const seg = pats.length > 1 ? `<div class="chips" role="group" aria-label="Direction">${pats.map((p, i) => `<button type="button" class="chip" data-act="pat" data-p="${i}" aria-pressed="${i === pi}">to ${esc(p.head)}</button>`).join('')}</div>` : '';
  const rows = pat ? pat.stops.map((s) => `<li><button type="button" class="tap" data-act="stop" data-feed="${esc(feed.id)}" data-s="${topStop(feed, s)}" data-route="${r}"><span class="dot" aria-hidden="true"></span><span class="grow"><span class="title">${esc(feed.stops.name[s])}</span>${feed.stops.code[s] ? `<span class="meta">Stop ${esc(feed.stops.code[s])}</span>` : ''}</span><span class="chev" aria-hidden="true">›</span></button></li>`).join('') : '';
  return `${header(S.routeMode(feed, r) + ' ' + S.routeLabel(feed, r), true, '', feed.routes.long[r] || '')}
  <main>${seg}<div class="card"><ul class="list">${rows || '<li class="empty">No trips on this route.</li>'}</ul></div></main>`;
}

// ---------- More ----------
function viewMore() {
  const feeds = Array.from(state.feeds.values());
  const t24 = state.settings.use24;
  const opt = (v, cur, label) => `<option value="${v}"${String(cur) === String(v) ? ' selected' : ''}>${label}</option>`;
  return `${header('More')}
  <main><div class="wide-2"><div>
    <div class="card">
      <h2>Your timetables</h2>
      <ul class="list">${feeds.map((f) => {
        const m = f.meta;
        return `<li><button type="button" class="tap" data-act="feedinfo" data-feed="${esc(f.id)}"><span class="grow"><span class="title">${esc(m.name)}</span><span class="meta">${m.start && m.end ? 'Covers ' + esc(S.fmtDate(m.start)) + ' to ' + esc(S.fmtDate(m.end)) : ''}${m.counts ? ' · ' + m.counts.stops.toLocaleString() + ' stops, ' + m.counts.routes + ' routes' : ''}</span></span><span class="chev" aria-hidden="true">›</span></button></li>`;
      }).join('')}</ul>
      <button type="button" class="btn" data-act="get" style="margin-top:.6rem">Add another city or transit agency</button>
    </div>
    <div class="card">
      <h2>Transit agency list</h2>
      <p class="small">${state.catalog ? `${state.catalog.length.toLocaleString()} agencies` : 'The list'}${state.catalogMade ? `, from ${esc(S.fmtDate(+state.catalogMade.replace(/-/g, ''), { month: 'short', day: 'numeric', year: 'numeric' }))}` : ''}. It comes from MobilityData's free Mobility Database. We refresh it every Sunday and it comes with Bus Life's updates, so it works with no internet.</p>
      <p class="small muted">See the list: <a href="${CATALOG_PAGE}" target="_blank" rel="noopener noreferrer">github.com/MobilityData/mobility-database-catalogs</a></p>
      <button type="button" class="btn" data-act="updatelist">Update the list now</button>
    </div>
    <div class="card">
      <h2>Look</h2>
      <div class="field"><label for="set24">Time format</label><select id="set24">${opt('null', t24, 'Same as my phone')}${opt('false', t24, '12-hour (2:30 PM)')}${opt('true', t24, '24-hour (14:30)')}</select></div>
      <div class="field"><label for="settext">Text size</label><select id="settext">${opt('normal', state.settings.text, 'Normal')}${opt('large', state.settings.text, 'Large')}${opt('xl', state.settings.text, 'Extra large')}</select></div>
      <div class="field"><label for="settheme">Colors</label><select id="settheme">${opt('auto', state.settings.theme, 'Same as my phone')}${opt('dark', state.settings.theme, 'Dark')}${opt('light', state.settings.theme, 'Light')}</select></div>
    </div>
  </div><div>
    <div class="card">
      <h2>Help videos</h2>
      <p class="small muted">These open YouTube in your browser.</p>
      <ul class="list">
        <li><a class="tap" href="https://www.youtube.com/results?search_query=how+to+ride+the+city+bus+for+the+first+time" target="_blank" rel="noopener noreferrer"><span class="grow"><span class="title">Riding the bus for the first time</span></span><span class="chev" aria-hidden="true">↗</span></a></li>
        <li><a class="tap" href="https://www.youtube.com/results?search_query=how+to+read+a+bus+schedule" target="_blank" rel="noopener noreferrer"><span class="grow"><span class="title">How to read a bus timetable</span></span><span class="chev" aria-hidden="true">↗</span></a></li>
        <li><a class="tap" href="https://www.youtube.com/results?search_query=how+to+pay+bus+fare+and+transfer" target="_blank" rel="noopener noreferrer"><span class="grow"><span class="title">Paying the fare and transfers</span></span><span class="chev" aria-hidden="true">↗</span></a></li>
      </ul>
    </div>
    <div class="card">
      <h2>Report a bug</h2>
      <p class="small">Something not working? Tell us what happened. You see exactly what gets sent before you send it.</p>
      <button type="button" class="btn" data-act="reportbug">Report a bug</button>
    </div>
    ${guardCard()}
    <div class="card small">
      <h2>Privacy</h2>
      <p>Bus Life has no account, no ads and no trackers. Your stops and settings stay on this device.</p>
      <p>Bus Life works offline and never goes online by itself. It only goes online when you tap to download a timetable, straight from the transit agency's own website, when you tap Send on a bug report, or to update the agency list from MobilityData's page on github.com. Report a bug sends your words, the app version and the Android version to the Victis bug intake (bugs.victis.systems), only when you tap Send. A report written with no connection waits on the phone and goes when it's back online. "Stops near me" uses your location on this device only; it is never sent anywhere.</p>
      <p>${esc(guardSentence())}</p>
      <p>Questions about privacy: victis.systems@gmail.com</p>
    </div>
    <div class="card small">
      <h2>About</h2>
      <p>Bus Life ${VERSION} from Victis. Free, open source (Apache-2.0).</p>
      <p>Times are each agency's scheduled times, not live tracking. Detours, holidays and late buses can change them, so check with your transit agency when it matters.</p>
      <p class="muted">Uses fflate (MIT) to open timetable files. The list of transit agencies comes from MobilityData's Mobility Database catalog (Apache-2.0). Timetables belong to each transit agency.</p>
    </div>
  </div></div></main>`;
}

function feedInfoSheet(id) {
  const feed = state.feeds.get(id);
  if (!feed) return;
  const m = feed.meta;
  const ag = (m.agencies || []).map((a) => `<li>${esc(a.name)}${a.phone ? ' · ' + esc(a.phone) : ''}${/^https?:\/\//.test(a.url || '') ? ` · <a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">website</a>` : ''}</li>`).join('');
  const sh = openSheet(`<h2>${esc(m.name)}</h2>
    <p>${m.start && m.end ? 'Covers ' + esc(S.fmtDate(m.start)) + ' to ' + esc(S.fmtDate(m.end)) + '.' : ''} Downloaded ${esc(new Date(m.loadedAt).toLocaleDateString())}.</p>
    ${m.counts ? `<p class="muted small">${m.counts.stops.toLocaleString()} stops, ${m.counts.routes} routes, ${m.counts.trips.toLocaleString()} trips.</p>` : ''}
    ${ag ? `<ul class="small">${ag}</ul>` : ''}
    ${m.source ? '<button type="button" class="btn primary" data-act="update">Get the newest timetable</button>' : '<p class="small muted">To update, choose the newer file from More, then Add another city.</p>'}
    <button type="button" class="btn danger" data-act="remove">Remove this timetable</button>
    <button type="button" class="btn" data-act="close">Close</button>`);
  sh.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'close') closeSheet();
    if (b.dataset.act === 'update') { closeSheet(); updateFeed(id); }
    if (b.dataset.act === 'remove') {
      b.disabled = true;
      // The delete PIN (when one is set) and a place in Recently deleted come first. The timetable itself stays on
      // this device, marked as removed, while Recently deleted holds it (see store.js).
      const at = new Date().toISOString();
      const gd = await guardDelete(`the ${m.name} timetable`, 'timetable', ('Timetable: ' + m.name).slice(0, 200), { id, name: m.name, deletedAt: at }, 'Remove');
      if (!gd) { b.disabled = false; return; }
      try {
        if (gd.id) await markFeedRemoved(id, at); else await deleteFeed(id);
      } catch {
        unkeep(gd);
        b.disabled = false;
        toast('Couldn\'t remove it. Try again.');
        return;
      }
      state.feeds.delete(id);
      closeSheet();
      toast(`Removed ${m.name}`);
      if (!state.feeds.size) setTab('home'); else render();
    }
  });
}

// ---------- Getting a timetable ----------
function viewGet(scr) {
  const q = scr.q || '';
  return `${header('Get a timetable', true)}
  <main>
    <div class="card">
      <label for="cq" class="small muted">Your city, state or transit agency</label>
      <input id="cq" type="search" autocomplete="off" enterkeyhint="search" placeholder="For example: Baltimore" value="${esc(q)}">
      <div id="cresults"><p class="note">Bus Life downloads the timetable once, straight from the agency's website. After that it works with no signal.</p></div>
    </div>
    <div class="card">
      <h2>Other ways</h2>
      <button type="button" class="btn" data-act="pickfile">Choose a timetable file (.zip)</button>
      <button type="button" class="btn" data-act="pasteurl">Paste a download link</button>
      <p class="note">Transit agencies publish their timetable as a "GTFS" .zip file for apps. If yours isn't in the list, search the web for your agency's name and "GTFS", or ask them for it.</p>
    </div>
  </main>`;
}

// The agency list: the copy built into Bus Life (refreshed every Sunday), or
// a newer copy the person downloaded with "Update the list now".
const SAVED_CATALOG = 'busLife.catalog.v1';

function savedCatalog() {
  try {
    const doc = JSON.parse(localStorage.getItem(SAVED_CATALOG) || 'null');
    return validCatalog(doc, MIN_FEEDS) ? doc : null;
  } catch { return null; }
}

function useCatalog(doc) {
  state.catalogMade = doc ? String(doc.made || '') : '';
  state.catalog = doc ? doc.feeds.map((f) => ({ ...f, key: S.fold([f.p, f.n, f.m, f.s, f.c, countryName(f.c)].join(' ')) })) : [];
  return state.catalog;
}

async function loadCatalog() {
  if (state.catalog) return state.catalog;
  let doc = null;
  try {
    const r = await fetch('catalog.json');
    const j = await r.json();
    if (validCatalog(j)) doc = j;
  } catch { /* fall back to a saved copy */ }
  const mine = savedCatalog();
  if (mine && (!doc || String(mine.made) > String(doc.made))) doc = mine;
  return useCatalog(doc);
}

// Builds the newest agency list from MobilityData's catalog (a zip of
// small JSON files, a few MB) on this device. Goes online only because the
// person tapped "Update the list now".
async function updateCatalog(onProgress) {
  const bytes = await download(CATALOG_ZIP, (done, total) => onProgress(total ? `Downloading ${fmtBytes(done)} of ${fmtBytes(total)}` : `Downloading ${fmtBytes(done)}`));
  onProgress('Reading the list');
  const { listZip, readZipText } = await import('./zip.js');
  let files;
  try { files = listZip(bytes).filter((f) => isScheduleEntry(f.name)); } catch { const e = new Error('bad'); e.code = 'list-bad'; throw e; }
  const rows = [];
  for (let i = 0; i < files.length; i++) {
    let text = '';
    try {
      readZipText(bytes, files[i], (t) => { text += t; });
      rows.push(catalogRow(JSON.parse(text)));
    } catch { /* skip one broken entry */ }
    if (i % 200 === 199) { onProgress(`Reading the list (${i + 1} of ${files.length})`); await new Promise((r) => setTimeout(r, 0)); }
  }
  const doc = finishCatalog(rows);
  if (!validCatalog(doc, MIN_FEEDS)) { const e = new Error('bad'); e.code = 'list-bad'; throw e; }
  try { localStorage.setItem(SAVED_CATALOG, JSON.stringify(doc)); } catch { const e = new Error('space'); e.code = 'no-space'; throw e; }
  useCatalog(doc);
  return doc;
}

function updateListSheet() {
  if (state.busy) return;
  const sh = openSheet(`<h2>Update the agency list?</h2>
    <p>Bus Life will download the newest list from MobilityData's page on <strong>github.com</strong>. It's a few MB.</p>
    <p class="small muted">Nothing about you is sent, and your timetables don't change. Bus Life goes online only for this download.</p>
    <p id="listmsg" class="small" hidden></p>
    <div id="listact"><button type="button" class="btn primary" data-act="go">Update the list</button>
    <button type="button" class="btn" data-act="close">Cancel</button></div>`);
  const msg = sh.querySelector('#listmsg');
  const say = (t, bad) => { msg.textContent = t; msg.hidden = false; msg.style.color = bad ? 'var(--bad)' : ''; };
  sh.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'close') { if (!state.busy) closeSheet(); return; }
    if (b.dataset.act !== 'go' || state.busy) return;
    state.busy = true;
    sh.querySelector('#listact').hidden = true;
    say('Starting');
    try {
      const doc = await updateCatalog((t) => say(t));
      state.busy = false;
      closeSheet();
      toast(`Agency list updated: ${doc.feeds.length.toLocaleString()} agencies`);
      if (top().view === 'more' || top().view === 'get') render();
    } catch (err) {
      state.busy = false;
      const code = err && err.code;
      say(code === 'list-bad' ? 'The download didn\'t look right, so Bus Life kept the list it has.'
        : code === 'no-space' ? ERRORS['no-space']
        : code === 'cors' ? 'This browser can\'t download the list. The website gets the new list every Sunday on its own.'
        : 'Couldn\'t download the list. Check your connection and try again. Bus Life kept the list it has.', true);
      const act = sh.querySelector('#listact');
      act.innerHTML = '<button type="button" class="btn" data-act="close">OK</button>';
      act.hidden = false;
    }
  });
}

function countryName(cc) {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(cc) || ''; } catch { return ''; }
}

function catalogResults(q) {
  const cat = state.catalog || [];
  const words = S.fold(q).split(' ').filter(Boolean);
  if (!words.length) return '<p class="note">Bus Life downloads the timetable once, straight from the agency\'s website. After that it works with no signal.</p>';
  // A city, state, country or agency-name match comes before a timetable that only names the word in a long list of agencies.
  const near = (f) => { const k = S.fold([f.p.length <= 60 ? f.p : '', f.n, f.m, f.s, countryName(f.c)].filter(Boolean).join(' ')); return words.every((w) => k.indexOf(w) >= 0) ? 0 : 1; };
  const hits = cat.filter((f) => words.every((w) => f.key.indexOf(w) >= 0)).sort((a, b) => near(a) - near(b)).slice(0, 40);
  if (!hits.length) return `<p class="muted" style="margin-top:.6rem">Nothing found for "${esc(q)}". Try just the city, or the agency's name. You can also paste a download link below.</p>`;
  return `<ul class="list" style="margin-top:.4rem">${hits.map((f) => `<li><button type="button" class="tap" data-act="pickcat" data-id="${f.id}"><span class="grow"><span class="title two-lines">${esc(f.p)}</span><span class="meta">${esc([f.n && f.n !== f.p ? f.n : '', f.m, f.s, countryName(f.c) || f.c].filter(Boolean).join(' · '))}</span></span><span class="chev" aria-hidden="true">›</span></button></li>`).join('')}</ul>`;
}

function confirmDownload(name, url, id, place) {
  if (isNative() && !nativeDownloader()) { browserDownloadSheet({ url, id, name }, place); return; }
  let host = '';
  try { host = new URL(url).hostname; } catch { /* ignore */ }
  const sh = openSheet(`<h2>Download ${esc(name)}?</h2>
    ${place ? `<p class="muted">${esc(place)}</p>` : ''}
    <p>Bus Life will download this timetable once, from <strong>${esc(host)}</strong>. Big cities can be 20 to 100 MB, so Wi-Fi is best.</p>
    <p class="small muted">Nothing about you is sent. Your phone just asks that website for the file.</p>
    <button type="button" class="btn primary" data-act="go">Download</button>
    ${isNative() ? '<button type="button" class="btn" data-act="browser">Use my browser instead</button>' : ''}
    <button type="button" class="btn" data-act="close">Cancel</button>`);
  sh.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'close') closeSheet();
    if (b.dataset.act === 'go') startDownload({ url, id, name, place });
    if (b.dataset.act === 'browser') browserDownloadSheet({ url, id, name }, place);
  });
}

// Bus Life never goes online by itself. When someone taps Download, the
// Android app fetches the file with its own downloader (VictisDownload) and a
// browser uses fetch(). If that can't work, the phone's browser downloads the
// file and Bus Life opens it, which is also offered as "Use my browser instead".
const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const nativeDownloader = () => isNative() && window.Capacitor.Plugins && window.Capacitor.Plugins.VictisDownload;

function startDownload(job) {
  if (isNative() && !nativeDownloader()) browserDownloadSheet(job);
  else runImport(job);
}

function browserDownloadSheet(job, why) {
  let host = '';
  try { host = new URL(job.url).hostname; } catch { /* ignore */ }
  const sh = openSheet(`<h2>Get ${esc(job.name || 'the timetable')}</h2>
    ${why ? `<p class="muted">${esc(why)}</p>` : ''}
    <ol class="steps">
      <li>Tap <strong>Download the file</strong>. Your browser gets it from <strong>${esc(host)}</strong> and saves it in Downloads.</li>
      <li>Come back to Bus Life and tap <strong>Open the downloaded file</strong>.</li>
    </ol>
    <a class="btn primary" href="${esc(job.url)}" target="_blank" rel="noopener noreferrer">Download the file</a>
    <button type="button" class="btn" data-act="pick">Open the downloaded file</button>
    <button type="button" class="btn" data-act="close">Cancel</button>
    <p class="small muted">Nothing about you is sent. Big cities can be 20 to 100 MB, so Wi-Fi is best.</p>`);
  sh.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'close') closeSheet();
    if (b.dataset.act === 'pick') pickFile({ id: job.id, name: job.name, source: job.url });
  });
}

function pasteUrlSheet() {
  const sh = openSheet(`<h2>Paste a download link</h2>
    <div class="field"><label for="gurl">Link to the timetable .zip file</label><input id="gurl" type="url" inputmode="url" autocomplete="off" placeholder="https://"></div>
    <p id="urlerr" class="small" style="color:var(--bad)" hidden></p>
    <button type="button" class="btn primary" data-act="go">Download</button>
    <button type="button" class="btn" data-act="close">Cancel</button>`);
  sh.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'close') closeSheet();
    if (b.dataset.act === 'go') {
      const v = sh.querySelector('#gurl').value.trim();
      let u = null;
      try { u = new URL(v); } catch { /* ignore */ }
      if (!u || !/^https?:$/.test(u.protocol)) {
        const er = sh.querySelector('#urlerr');
        er.textContent = 'That doesn\'t look like a web link. It should start with https://';
        er.hidden = false;
        return;
      }
      startDownload({ url: u.href, id: 'url-' + hashStr(u.href), name: '' });
    }
  });
}

function pickFile(opts = {}) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.zip,application/zip,application/x-zip-compressed';
  inp.style.display = 'none';
  inp.onchange = () => {
    const f = inp.files && inp.files[0];
    inp.remove();
    if (f) runImport({ file: f, id: opts.id || 'file-' + hashStr(f.name + ':' + f.size), name: opts.name || '', source: opts.source || '' });
  };
  document.body.appendChild(inp);
  inp.click();
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

const STAGES = { agency: 'Reading the timetable', stops: 'Reading stops', routes: 'Reading routes', calendar: 'Reading days of service', trips: 'Reading trips', times: 'Reading times', sort: 'Putting times in order', frequencies: 'Filling in repeating trips', boards: 'Building stop boards', done: 'Almost done', saving: 'Saving on this device' };

const ERRORS = {
  'not-zip': 'That file isn\'t a timetable .zip file.',
  'broken-zip': 'That file is damaged or didn\'t finish downloading. Try again.',
  'zip-in-zip': 'This file holds other .zip files inside. Open it on a computer and choose the timetable .zip inside.',
  'missing-file': 'That .zip isn\'t a GTFS timetable (it\'s missing a part bus timetables need).',
  'encrypted': 'That file is locked with a password.',
  'unsupported': 'That file is packed in a way Bus Life can\'t open.',
  'bad-file': 'Part of the timetable is in a format Bus Life can\'t read.',
  'no-stops': 'That timetable has no stops in it.',
  'no-routes': 'That timetable has no routes in it.',
  'no-trips': 'That timetable has no trips in it.',
  'no-times': 'That timetable has no times in it.',
  'too-big': 'This timetable is too big for Bus Life on this phone. Ask the agency if they publish a smaller one, for example just buses.',
  'too-big-phone': 'This phone ran out of memory reading that timetable. Close other apps and try again, or ask the agency for a smaller file (for example just buses).',
  'no-space': 'Your phone is out of space. Free some up and try again.',
  'download': 'The download didn\'t work. Check your connection and try again.',
  'cors': 'This website doesn\'t let browsers download the file directly. Download the .zip yourself, then choose it with "Choose a timetable file".',
  'http': 'The agency\'s website didn\'t send the file.',
  'failed': 'Something went wrong reading that timetable.',
};

async function runImport(job) {
  const sh = openSheet(`<h2 id="imph">Getting your timetable</h2>
    <p id="impstage">Starting…</p>
    <div class="progress" aria-hidden="true"><div id="impbar"></div></div>
    <p class="small muted" id="impnote">Keep Bus Life open until this finishes.</p>
    <div id="impact"></div>`);
  state.busy = true;
  const stage = (t, frac) => {
    const st = sh.querySelector('#impstage');
    if (st) st.textContent = t;
    const bar = sh.querySelector('#impbar');
    if (bar && frac != null) bar.style.width = Math.round(frac * 100) + '%';
  };
  const fail = (code, detail) => {
    state.busy = false;
    sh.querySelector('#imph').textContent = 'That didn\'t work';
    let msg = ERRORS[code] || ERRORS.failed;
    if (code === 'http' && detail) msg += ' (error ' + detail + ')';
    stage(msg, null);
    sh.querySelector('.progress').hidden = true;
    sh.querySelector('#impnote').hidden = true;
    sh.querySelector('#impact').innerHTML = '<button type="button" class="btn" data-act="close">OK</button>';
    sh.querySelector('[data-act=close]').onclick = () => closeSheet();
  };
  let bytes;
  try {
    if (job.file) {
      stage('Opening the file', 0.02);
      bytes = new Uint8Array(await job.file.arrayBuffer());
    } else {
      bytes = await download(job.url, (done, total) => stage(total ? `Downloading ${fmtBytes(done)} of ${fmtBytes(total)}` : `Downloading ${fmtBytes(done)}`, total ? 0.3 * (done / total) : null));
    }
  } catch (e) {
    if (e.code === 'download' && job.url && isNative()) {
      // Bus Life's own downloader couldn't get it (for example an http:// only
      // site): the phone's browser may still manage.
      state.busy = false;
      closeSheet();
      browserDownloadSheet(job, 'Bus Life couldn\'t download the file itself, so try your browser.');
      return;
    }
    if (e.code === 'cors' && job.url) {
      // The agency's site doesn't allow downloads from web pages: let the
      // browser itself download it instead.
      state.busy = false;
      closeSheet();
      browserDownloadSheet(job, 'This website doesn\'t let Bus Life download the file itself, so your browser will.');
      return;
    }
    fail(e.code || 'download', e.detail);
    return;
  }
  const source = job.url || job.source || '';
  const id = job.id;
  const onProgress = (p) => stage(STAGES[p.stage] || 'Working', (job.file ? 0.05 : 0.3) + (job.file ? 0.95 : 0.7) * p.frac);
  let result;
  try {
    result = await importInWorker(bytes, { id, name: job.name, source }, onProgress);
  } catch (e) {
    fail(e.code || 'failed', e.detail);
    return;
  }
  try {
    const feed = await loadFeed(id);
    feed.id = id;
    state.feeds.set(id, feed);
  } catch {
    fail('failed');
    return;
  }
  askToKeep();
  state.busy = false;
  closeSheet();
  toast(`${result.meta.name} is ready. It works offline now.`);
  setTab('home');
}

async function updateFeed(id) {
  const feed = state.feeds.get(id);
  if (!feed || !feed.meta.source) return;
  startDownload({ url: feed.meta.source, id, name: feed.meta.name });
}

function importInWorker(bytes, info, onProgress) {
  return new Promise((resolve, reject) => {
    let w;
    let sent = false;
    let settled = false;
    const done = (fn, v) => { if (!settled) { settled = true; try { w && w.terminate(); } catch { /* gone */ } fn(v); } };
    const here = () => importHere(bytes, info, onProgress).then((v) => done(resolve, v), (e) => done(reject, e));
    try {
      w = new Worker(new URL('./import-worker.js', import.meta.url), { type: 'module' });
    } catch {
      // No module workers: do it here instead (the screen may pause a moment).
      here();
      return;
    }
    w.onmessage = (ev) => {
      const m = ev.data || {};
      if (m.type === 'ready' && !sent) {
        sent = true;
        // Hand the file over without copying it (big timetables are 100 MB+).
        w.postMessage({ bytes, ...info }, [bytes.buffer]);
      } else if (m.type === 'progress') onProgress(m);
      else if (m.type === 'done') done(resolve, m);
      else if (m.type === 'error') { const e = new Error(m.code); e.code = m.code; e.detail = m.detail; done(reject, e); }
    };
    w.onerror = (ev) => {
      if (ev && ev.preventDefault) ev.preventDefault();
      try { w.terminate(); } catch { /* gone */ }
      if (!sent) { here(); return; }
      // The worker had the file and then broke (most often out of memory).
      const e = new Error('failed'); e.code = 'too-big-phone'; done(reject, e);
    };
  });
}

async function importHere(bytes, info, onProgress) {
  const { importGtfs, GtfsError } = await import('./gtfs.js');
  const { saveFeed } = await import('./store.js');
  try {
    const feed = importGtfs(bytes, { name: info.name, source: info.source, onProgress });
    await saveFeed(info.id, feed);
    return { id: info.id, meta: feed.meta };
  } catch (e) {
    const err = new Error('failed');
    err.code = e instanceof GtfsError ? e.code : (e && /quota/i.test(String(e.name || e.message)) ? 'no-space' : 'failed');
    err.detail = e.detail;
    throw err;
  }
}

// Downloads a file. On Android this uses the app's own downloader (no browser
// limits, nothing kept in memory twice); in a browser it uses fetch().
async function download(url, onProgress) {
  const cap = window.Capacitor;
  const plug = cap && cap.isNativePlatform && cap.isNativePlatform() && cap.Plugins && cap.Plugins.VictisDownload;
  if (plug) {
    let handle;
    try {
      handle = await plug.addListener('progress', (p) => onProgress(p.done, p.total));
    } catch { /* progress is optional */ }
    try {
      const res = await plug.download({ url });
      const r = await fetch(cap.convertFileSrc(res.path));
      const buf = new Uint8Array(await r.arrayBuffer());
      plug.remove({ path: res.path }).catch(() => {});
      return buf;
    } catch (e) {
      const err = new Error('download');
      const msg = String((e && e.message) || '');
      const m = msg.match(/HTTP (\d{3})/);
      err.code = m ? 'http' : 'download';
      err.detail = m ? m[1] : '';
      throw err;
    } finally {
      if (handle && handle.remove) handle.remove();
    }
  }
  let res;
  try {
    res = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
  } catch {
    const err = new Error('cors');
    err.code = navigator.onLine === false ? 'download' : 'cors';
    throw err;
  }
  if (!res.ok) { const err = new Error('http'); err.code = 'http'; err.detail = String(res.status); throw err; }
  const total = +res.headers.get('content-length') || 0;
  if (!res.body || !res.body.getReader) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts = [];
  let done = 0;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    parts.push(value);
    done += value.length;
    onProgress(done, total);
  }
  const out = new Uint8Array(done);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------- events ----------
function bind(scr) {
  const q = document.getElementById('q');
  if (q) {
    const show = () => { scr.q = q.value; document.getElementById('results').innerHTML = searchResults(q.value); };
    q.addEventListener('input', show);
    if (scr.q) show();
  }
  const cq = document.getElementById('cq');
  if (cq) {
    const show = async () => {
      scr.q = cq.value;
      await loadCatalog();
      if (cq.value === scr.q) document.getElementById('cresults').innerHTML = catalogResults(cq.value);
    };
    cq.addEventListener('input', show);
    if (scr.q) show();
  }
  const pd = document.getElementById('pickdate');
  if (pd) pd.addEventListener('change', () => {
    const v = pd.value.replace(/-/g, '');
    if (/^\d{8}$/.test(v)) { scr.date = +v; render(); }
  });
  const sel = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('change', () => { fn(el.value); save(); render(); }); };
  sel('set24', (v) => { state.settings.use24 = v === 'null' ? null : v === 'true'; });
  sel('settext', (v) => { state.settings.text = v; });
  sel('settheme', (v) => { state.settings.theme = v; });
}

$app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  const scr = top();
  switch (act) {
    case 'back': history.back(); break;
    case 'get': go({ view: 'get' }); break;
    case 'pickfile': pickFile(); break;
    case 'pasteurl': pasteUrlSheet(); break;
    case 'pickcat': {
      const f = (state.catalog || []).find((x) => String(x.id) === b.dataset.id);
      if (f) confirmDownload(f.p, f.u, 'mdb-' + f.id, [f.n && f.n !== f.p ? f.n : '', f.m, f.s, countryName(f.c)].filter(Boolean).join(' · '));
      break;
    }
    case 'stop': {
      const feed = state.feeds.get(b.dataset.feed);
      const s = +b.dataset.s;
      if (!feed || !(s >= 0)) break;
      remember(feed, s);
      go({ view: 'stop', feed: feed.id, s, route: b.dataset.route != null ? +b.dataset.route : null });
      break;
    }
    case 'unfav': {
      const gone = state.settings.favorites.find((f) => f.feed === b.dataset.feed && f.stop === b.dataset.stop);
      if (!gone) break;
      guardDelete('this stop from My stops', 'stop', favLabel(gone), { fav: gone, at: state.settings.favorites.indexOf(gone) }).then((gd) => {
        if (!gd) return;
        state.settings.favorites = state.settings.favorites.filter((f) => !(f.feed === gone.feed && f.stop === gone.stop));
        save(); render();
      });
      break;
    }
    case 'fav': toggleFav(scr); break;
    case 'mode': scr.mode = b.dataset.m; render(); break;
    case 'rfilter': scr.route = +b.dataset.r < 0 ? null : +b.dataset.r; render(); break;
    case 'day': scr.date = +b.dataset.d; render(); break;
    case 'trip': go({ view: 'trip', feed: scr.feed, trip: +b.dataset.trip, day: +b.dataset.day, here: S.stopGroup(state.feeds.get(scr.feed), scr.s) }); break;
    case 'route': go({ view: 'route', feed: b.dataset.feed, r: +b.dataset.r }); break;
    case 'pat': scr.p = +b.dataset.p; render(); break;
    case 'near': go({ view: 'near' }); findMe(); break;
    case 'near-retry': findMe(); break;
    case 'feedinfo': feedInfoSheet(b.dataset.feed); break;
    case 'update': updateFeed(b.dataset.feed); break;
    case 'updatelist': updateListSheet(); break;
    case 'reportbug': if (window.VictisReportBug) window.VictisReportBug.open(); break;
    case 'guard-settings': if (G()) G().openSettings().then(afterGuardSheet); break;
    case 'guard-trash': if (G()) G().openTrash().then(afterGuardSheet); break;
    default: break;
  }
});

function remember(feed, s) {
  const id = feed.stops.id[s];
  const r = state.settings.recent.filter((x) => !(x.feed === feed.id && x.stop === id));
  r.unshift({ feed: feed.id, stop: id, name: feed.stops.name[s] });
  state.settings.recent = r.slice(0, 12);
  save();
}

function toggleFav(scr) {
  const feed = state.feeds.get(scr.feed);
  if (!feed) return;
  const id = feed.stops.id[scr.s];
  const favs = state.settings.favorites;
  const i = favs.findIndex((f) => f.feed === feed.id && f.stop === id);
  if (i >= 0) {
    // The delete PIN (when one is set) and a copy in Recently deleted come first; Undo stays as it was.
    const gone = favs[i];
    guardDelete('this stop from My stops', 'stop', favLabel(gone), { fav: gone, at: i }).then((gd) => {
      if (!gd) return;
      const now = state.settings.favorites;
      const j = now.indexOf(gone);
      if (j < 0) { unkeep(gd); return; }
      const removed = now.splice(j, 1)[0];
      save(); render();
      toast('Removed from My stops', 'Undo', () => { state.settings.favorites.splice(j, 0, removed); save(); render(); unkeep(gd); });
    });
  } else {
    favs.push({ feed: feed.id, stop: id, name: feed.stops.name[scr.s] });
    save(); render();
    toast('Added to My stops');
  }
}

// ---------- start ----------
async function start() {
  applyLook();
  if (G()) G().init({ app: 'victis-bus-life', name: 'Bus Life', restore: restoreDeleted });
  try {
    state.metas = await listFeeds();
    for (const m of state.metas) {
      try {
        const f = await loadFeed(m.id);
        if (f && f.byStop) state.feeds.set(m.id, f);
      } catch (e) { console.error('Could not open timetable', m.id, e); }
    }
  } catch (e) {
    console.error(e);
    $app.innerHTML = `<main><div class="card"><p class="big">Bus Life can't open its storage.</p><p>If this is a private browser window, open Bus Life in a normal window. Otherwise, close it and open it again.</p></div></main>`;
    return;
  }
  try { history.replaceState({ depth: 1 }, ''); } catch { /* ignore */ }
  render();
  purgeRemoved();
  // Report a bug (More): sends only on Send; one written offline waits on the phone and goes when it's back online.
  if (window.VictisReportBug) window.VictisReportBug.init({ app: 'victis-bus-life', name: 'Bus Life', version: VERSION });
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !window.Capacitor && location.hostname !== 'localhost') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

window.__busLife = { state, render, go, setTab, runImport, VERSION };
start();
