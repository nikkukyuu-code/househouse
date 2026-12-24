/**
 * トリックハウスバトル — online ranking client (COM ランカーレベル 3-win search-time, lower is better;
 * 普通レベル matches never touch the streak / ranking).
 * NEW localStorage keys only (never rename existing progress keys). Each has a -bak copy.
 */
import { sealScore } from './seal.js?v=20261224154304';
import { $, showScreen, attachScrollHint } from './ui.js?v=20261224154304';

const PROD_API = 'https://house-ranking.nikkukyuu.workers.dev';
const TEST_API = 'https://house-ranking-test.nikkukyuu.workers.dev';
export const RANK_API = (typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname))
  ? TEST_API
  : PROD_API;

const K_ID = 'househouse-rank-online-id';
const K_SECRET = 'househouse-rank-online-secret';
const K_NICK = 'househouse-rank-nickname';
const K_STREAK = 'househouse-rank-streak-v1';
const K_PENDING = 'househouse-rank-pending-v1';
export const FAIL_MSG = '登録に失敗しました。今は混み合っているのですみませんが24時間後ランキングを押して登録し直してください。';
export const DEFAULT_NICK = '名無し';
export const DUP_MSG = '重複していますので数字を付加しました';
const PENDING_MAX = 20;
const LATE_PREFIX = 'late:';
const LATE_KEEP_MS = 6.9 * 24 * 3600 * 1000; // server accepts tokenless results up to 7 days after the match
const AUTO_RETRY_GAP_MS = 15000;           // automatic resend throttle (the button ignores it)
const JST = 9 * 3600 * 1000;

function lsGet(k) {
  try { return localStorage.getItem(k) || localStorage.getItem(k + '-bak') || ''; } catch (_) { return ''; }
}
function lsSet(k, v) {
  try { localStorage.setItem(k, v); localStorage.setItem(k + '-bak', v); } catch (_) {}
}

export function rankIdentity() {
  return { id: lsGet(K_ID), secret: lsGet(K_SECRET), nickname: lsGet(K_NICK) || DEFAULT_NICK };
}

async function api(path, { method = 'GET', body, timeout = 6000 } = {}) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = setTimeout(() => ctl && ctl.abort(), timeout);
  try {
    const r = await fetch(RANK_API + path, {
      method: body ? 'POST' : method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl ? ctl.signal : undefined,
      cache: 'no-store',
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) return { ok: false, status: r.status, message: j.message || '通信エラー', error: j.error };
    return j;
  } catch (_) {
    return { ok: false, offline: true, message: 'ランキングサーバーに接続できません' };
  } finally { clearTimeout(t); }
}

let registering = null;
export async function ensurePlayer() {
  const me = rankIdentity();
  if (me.id && me.secret) return { ok: true, ...me, adjusted: false };
  if (registering) return registering;
  registering = (async () => {
    const r = await api('/register', { method: 'POST', body: { nickname: me.nickname } });
    if (!r.ok) return { ok: false, message: r.message || FAIL_MSG };
    lsSet(K_ID, r.id); lsSet(K_SECRET, r.secret); lsSet(K_NICK, r.nickname);
    return { ok: true, id: r.id, secret: r.secret, nickname: r.nickname, adjusted: !!r.adjusted };
  })();
  try { return await registering; } finally { registering = null; }
}

export async function setNickname(name) {
  const me = rankIdentity();
  if (!me.id || !me.secret) {
    lsSet(K_NICK, String(name || '').slice(0, 12));
    return ensurePlayer();
  }
  const r = await api('/nickname', { method: 'POST', body: { id: me.id, secret: me.secret, nickname: name } });
  if (r.ok) lsSet(K_NICK, r.nickname);
  return r;
}

/* ---------- local streak (COM only) ---------- */
function emptyStreak() {
  return { streak: 0, times: [], bestMs: null, bestStreak: 0, lastWindowMs: null };
}
function cleanStreak(o) {
  if (!o || typeof o !== 'object') return emptyStreak();
  const times = Array.isArray(o.times) ? o.times.map((n) => Math.max(0, Math.floor(Number(n) || 0))).filter((n) => n > 0).slice(-50) : [];
  const streak = Math.max(0, Math.floor(Number(o.streak) || 0));
  const bestStreak = Math.max(streak, Math.floor(Number(o.bestStreak) || 0));
  const bestMs = o.bestMs == null ? null : Math.max(0, Math.floor(Number(o.bestMs)));
  const lastWindowMs = o.lastWindowMs == null ? null : Math.max(0, Math.floor(Number(o.lastWindowMs)));
  return { streak, times, bestMs, bestStreak, lastWindowMs };
}
export function loadStreak() {
  try {
    const a = JSON.parse(lsGet(K_STREAK) || 'null');
    return cleanStreak(a);
  } catch (_) { return emptyStreak(); }
}
function saveStreak(s) {
  const merged = cleanStreak(s);
  // never decrease bestStreak / never worsen bestMs
  const prev = loadStreak();
  merged.bestStreak = Math.max(merged.bestStreak, prev.bestStreak || 0);
  if (prev.bestMs != null && (merged.bestMs == null || merged.bestMs > prev.bestMs)) merged.bestMs = prev.bestMs;
  lsSet(K_STREAK, JSON.stringify(merged));
  return merged;
}

export function formatRankTime(ms) {
  const n = Math.max(0, Math.floor(Number(ms) || 0));
  const m = Math.floor(n / 60000);
  const s = Math.floor((n % 60000) / 1000);
  const frac = String(n % 1000).padStart(3, '0');
  if (m > 0) return `${m}:${String(s).padStart(2, '0')}.${frac}`;
  return `${s}.${frac}秒`;
}

/** Sum of ranking-relevant search times in the current COM streak (1 or 2 wins: all of them; 3+: last 3). */
export function streakRunMs(s) {
  if (!s || !s.streak || !Array.isArray(s.times) || !s.times.length) return null;
  const take = s.streak >= 3 ? 3 : s.streak;
  const part = s.times.slice(-take);
  if (part.length < take) return null;
  return part.reduce((a, b) => a + b, 0);
}

/** One-line status for a live streak toward / on the 3-win ranking. Null when streak is 0. */
export function streakStatusText(s) {
  const total = streakRunMs(s);
  if (!s || !s.streak || total == null) return null;
  const t = formatRankTime(total);
  if (s.streak === 1) return `1試合勝利中（あと2勝でランキング記録）合計 ${t}`;
  if (s.streak === 2) return `2連勝中 合計 ${t}`;
  if (s.streak === 3) return `3連勝中 合計 ${t}`;
  return `${s.streak}連勝中 直近3勝合計 ${t}`;
}

/** Apply a COM result locally. Returns {streak, windowMs, isPb, almost, bestMs, prevBestMs, bestStreak, searchMs}. */
export function applyComResult(won, searchMs) {
  const s = loadStreak();
  const ms = Math.max(0, Math.round(Number(searchMs) || 0));
  const prevBestMs = s.bestMs;
  if (!won) {
    s.streak = 0;
    s.times = [];
    s.lastWindowMs = null;
    saveStreak(s);
    return { streak: 0, windowMs: null, isPb: false, almost: false, bestMs: s.bestMs, prevBestMs, bestStreak: s.bestStreak, searchMs: ms };
  }
  s.times.push(ms);
  s.streak = (s.streak || 0) + 1;
  if (s.streak > (s.bestStreak || 0)) s.bestStreak = s.streak;
  let windowMs = null, isPb = false;
  if (s.streak >= 3 && s.times.length >= 3) {
    const last3 = s.times.slice(-3);
    windowMs = last3[0] + last3[1] + last3[2];
    s.lastWindowMs = windowMs;
    if (s.bestMs == null || windowMs < s.bestMs) { s.bestMs = windowMs; isPb = true; }
  }
  saveStreak(s);
  return { streak: s.streak, windowMs, isPb, almost: s.streak === 2, bestMs: s.bestMs, prevBestMs, bestStreak: s.bestStreak, searchMs: ms };
}

/* ---------- match token + submit ---------- */
let _match = null;
const randHex = (n) => { const u = new Uint8Array(n); crypto.getRandomValues(u); return [...u].map((x) => x.toString(16).padStart(2, '0')).join(''); };

/**
 * Called when a ランカーレベル COM match starts. Always creates a local match record with a random "lid" first, so
 * even when register / match-start fail (no token) the finished result can still be saved on this device and
 * registered later (tokenless late registration, sealed under "late:<lid>").
 */
export async function beginComRankMatch() {
  const m = { token: null, lid: randHex(16), startedAt: Date.now() };
  _match = m;
  const en = await ensurePlayer();
  if (!en.ok) return { ok: false, message: en.message, tokenless: true };
  let me = rankIdentity();
  let r = await api('/match/start', { method: 'POST', body: { id: me.id, secret: me.secret } });
  if (!r.ok && r.status === 401) {
    const re = await api('/register', { method: 'POST', body: { nickname: me.nickname } });
    if (re.ok) {
      lsSet(K_ID, re.id); lsSet(K_SECRET, re.secret); lsSet(K_NICK, re.nickname);
      me = rankIdentity();
      r = await api('/match/start', { method: 'POST', body: { id: me.id, secret: me.secret } });
    }
  }
  if (!r.ok || !r.token) return { ...r, tokenless: true };
  if (_match === m) m.token = r.token; // (a cancelled / replaced match keeps no token)
  return { ok: true, token: r.token };
}

export function cancelComRankMatch() { _match = null; }

const keyOf = (it) => (it && (it.token || (it.lid ? LATE_PREFIX + it.lid : '')));
function pendingList() {
  try { const l = JSON.parse(lsGet(K_PENDING) || '[]'); return Array.isArray(l) ? l.filter((x) => x && keyOf(x)) : []; } catch (_) { return []; }
}
function pendingSave(list) { lsSet(K_PENDING, JSON.stringify(list.slice(-PENDING_MAX))); notifyPending(); }
function pendingAdd(item) {
  const k = keyOf(item);
  const l = pendingList().filter((x) => keyOf(x) !== k);
  l.push(item); pendingSave(l);
}
function pendingRemove(key) { pendingSave(pendingList().filter((x) => keyOf(x) !== key)); }
export function pendingCount() { return pendingList().length; }
export function pendingHas(key) { return !!key && pendingList().some((x) => keyOf(x) === key); }
function notifyPending() {
  try { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('hh-rank-pending', { detail: { count: pendingList().length } })); } catch (_) {}
}
function isTransient(r) { return !!(r.offline || !r.status || r.status === 408 || r.status === 429 || r.status >= 500); }

export async function submitComResult(won, searchMs) {
  const m = _match;
  _match = null;
  if (!m) return { ok: false, skipped: true };
  await settleFlush(); // older saved results go first (keeps the win streak order on the server)
  const payload = { s: Math.max(0, Math.round(Number(searchMs) || 0)), w: won ? 1 : 0 };
  if (m.token) {
    const me = rankIdentity();
    if (me.id && me.secret) {
      let sealed;
      try { sealed = await sealScore(m.token, payload); }
      catch (e) { return { ok: false, message: '署名に失敗しました' }; }
      const r = await api('/match/submit', { method: 'POST', body: { id: me.id, secret: me.secret, token: m.token, ...sealed }, timeout: 10000 });
      if (r.ok) { pendingRemove(m.token); return r; }
      if (isTransient(r)) {
        pendingAdd({ token: m.token, sealed, won: payload.w, ms: payload.s, at: Date.now() });
        return { ok: false, pending: true, key: m.token, message: r.message };
      }
      return r;
    }
  }
  // No match token (registration / match start failed at the beginning): keep the result on this device
  // FIRST, then try to register + send it right away.
  const ended = Date.now();
  const dur = Math.max(0, ended - m.startedAt);
  let sealed;
  try { sealed = await sealScore(LATE_PREFIX + m.lid, { s: payload.s, w: payload.w, e: ended, d: dur, k: m.lid }); }
  catch (e) { return { ok: false, message: '署名に失敗しました' }; }
  const item = { lid: m.lid, sealed, won: payload.w, ms: payload.s, at: ended };
  const key = keyOf(item);
  pendingAdd(item);
  const fl = await retryPendingNow();
  if (!pendingHas(key)) return { ...(fl.last && fl.last.ok ? fl.last : { ok: true }), late: true };
  return { ok: false, pending: true, key, tokenless: true, unregistered: !!fl.registerFailed, message: fl.message };
}

let _flush = null;
let _lastAuto = 0;
function settleFlush() { return _flush ? _flush.catch(() => {}) : Promise.resolve(); }

/** Resend everything saved on this device (oldest first). Registers first when the result has no account yet. */
export function retryPendingNow() {
  if (_flush) return _flush;
  _flush = (async () => {
    const out = { sent: 0, remaining: 0, last: null, registerFailed: false, message: '' };
    let list = pendingList();
    const now = Date.now();
    // drop tokenless results the server would refuse anyway (older than 7 days)
    const stale = list.filter((it) => it.lid && now - (Number(it.at) || 0) > LATE_KEEP_MS);
    if (stale.length) { list = list.filter((it) => !stale.includes(it)); pendingSave(list); }
    if (!list.length) return out;
    list.sort((x, y) => (Number(x.at) || 0) - (Number(y.at) || 0));
    let me = rankIdentity();
    if (!me.id || !me.secret) {
      if (!list.some((it) => it.lid)) return { ...out, remaining: list.length };
      const en = await ensurePlayer();
      if (!en.ok) return { ...out, remaining: list.length, registerFailed: true, message: en.message || FAIL_MSG };
      me = rankIdentity();
    }
    let reRegistered = false;
    for (const it of list) {
      const key = keyOf(it);
      const body = it.lid
        ? { id: me.id, secret: me.secret, lid: it.lid, ...it.sealed, late: true }
        : { id: me.id, secret: me.secret, token: it.token, ...it.sealed, late: true };
      let r = await api('/match/submit', { method: 'POST', body, timeout: 10000 });
      if (!r.ok && r.status === 401 && it.lid && !reRegistered) {
        reRegistered = true;
        const re = await api('/register', { method: 'POST', body: { nickname: me.nickname } });
        if (re.ok) {
          lsSet(K_ID, re.id); lsSet(K_SECRET, re.secret); lsSet(K_NICK, re.nickname);
          me = rankIdentity();
          body.id = me.id; body.secret = me.secret;
          r = await api('/match/submit', { method: 'POST', body, timeout: 10000 });
        }
      }
      if (r.ok) { pendingRemove(key); out.sent++; out.last = r; continue; }
      if (it.lid ? !isTransient(r) && r.status !== 401 : (r.error === 'token' || r.error === 'seal' || r.error === 'expired')) { pendingRemove(key); continue; }
      out.message = r.message || '';
      break; // keep this and every newer result for the next try (order matters for the streak)
    }
    out.remaining = pendingList().length;
    return out;
  })();
  const done = () => { _flush = null; };
  _flush.then(done, done);
  return _flush;
}

/** Automatic resend (start-up, title, ranking screen, back online): throttled, never throws. */
export async function retryPending() {
  if (!pendingList().length) return null;
  if (!_flush && Date.now() - _lastAuto < AUTO_RETRY_GAP_MS) return null;
  _lastAuto = Date.now();
  try { return await retryPendingNow(); } catch (_) { return null; }
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { _lastAuto = 0; retryPending(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') retryPending(); });
}

export function fetchRanking(period, key) {
  const me = rankIdentity();
  const q = new URLSearchParams({ period: period || 'week' });
  if (key) q.set('key', key);
  if (me.id) q.set('id', me.id);
  return api('/ranking?' + q.toString());
}
export function fetchMedals(ids) {
  const list = (ids || []).filter(Boolean).slice(0, 4);
  if (!list.length) return Promise.resolve({ ok: true, medals: {} });
  return api('/medals?ids=' + encodeURIComponent(list.join(',')));
}

/* ---------- JST period helpers (match the Worker) ---------- */
export function periodKeys(ms = Date.now()) {
  const d = new Date(ms + JST);
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  const s = new Date(Date.UTC(y, m, day - d.getUTCDay()));
  return {
    day: `${y}-${p2(m + 1)}-${p2(day)}`,
    week: `${s.getUTCFullYear()}-${p2(s.getUTCMonth() + 1)}-${p2(s.getUTCDate())}`,
    month: `${y}-${p2(m + 1)}`,
    year: `${y}`,
  };
}
const p2 = (n) => String(n).padStart(2, '0');
export function shiftKey(type, key, n) {
  if (type === 'day') {
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + n));
    return `${dt.getUTCFullYear()}-${p2(dt.getUTCMonth() + 1)}-${p2(dt.getUTCDate())}`;
  }
  if (type === 'week') {
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + n * 7));
    return `${dt.getUTCFullYear()}-${p2(dt.getUTCMonth() + 1)}-${p2(dt.getUTCDate())}`;
  }
  if (type === 'month') {
    const [y, m] = key.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + n, 1));
    return `${dt.getUTCFullYear()}-${p2(dt.getUTCMonth() + 1)}`;
  }
  if (type === 'year') return String(Number(key) + n);
  return key;
}
export const PERIOD_JA = { day: '日間', week: '週間', month: '月間', year: '年間', alltime: '歴代' };
export function periodLabel(type, key) {
  if (type === 'alltime') return '歴代';
  if (type === 'year') return `${key}年`;
  if (type === 'month') { const [y, m] = key.split('-'); return `${y}年${Number(m)}月`; }
  if (type === 'week') { const [y, m, d] = key.split('-').map(Number); const end = new Date(Date.UTC(y, m - 1, d + 6)); return `${y}/${m}/${d}〜${end.getUTCMonth() + 1}/${end.getUTCDate()}`; }
  if (type === 'day') { const [y, m, d] = key.split('-'); return `${y}年${Number(m)}月${Number(d)}日`; }
  return key;
}

/* ---------- medals (period 1–3, house-themed) ---------- */
const PERIOD_COL = { day: '#4aa3ff', week: '#ff5a5a', month: '#c56bff', year: '#e8b84a' };
const METAL = { 1: { fill: '#f4d057', stroke: '#8a6a10', name: '金' }, 2: { fill: '#d0d7e2', stroke: '#5c6673', name: '銀' }, 3: { fill: '#d08a4a', stroke: '#6a3c14', name: '銅' } };
function medalCanvas(type, rank, cssSize) {
  const S = cssSize || 36;
  const cv = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  cv.width = Math.round(S * dpr); cv.height = Math.round(S * dpr);
  cv.style.width = S + 'px'; cv.style.height = S + 'px';
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  const cx = S / 2, cy = S / 2, R = S * 0.42;
  const M = METAL[rank] || METAL[3];
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2);
  const grd = g.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
  grd.addColorStop(0, '#fff8d0'); grd.addColorStop(0.35, M.fill); grd.addColorStop(1, M.stroke);
  g.fillStyle = grd; g.fill();
  g.strokeStyle = M.stroke; g.lineWidth = Math.max(1, S * 0.04); g.stroke();
  g.fillStyle = '#3a2208'; g.font = `900 ${Math.round(S * 0.38)}px sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(rank), cx, cy - S * 0.04);
  let lb = type === 'day' ? '日' : type === 'week' ? '週' : type === 'month' ? '月' : type === 'year' ? '年' : '';
  if (lb) {
    // 他言語: 期間名（Daily など）は漢字1字より長いので、札を広げて文字を縮め、読めないときは頭文字（D/W/M/Y）にする
    const NKI = typeof window !== 'undefined' ? window.NKI18N : null;
    const trans = !!(NKI && NKI.t && NKI.lang && NKI.lang !== 'ja');
    let bw = S * 0.42, fs = Math.round(S * 0.16);
    if (trans) {
      const maxW = S * 0.84, fnt = (px) => `800 ${px}px sans-serif`;
      let t = String(NKI.t(PERIOD_JA[type]) || lb);
      g.font = fnt(S * 0.2);
      let tw = g.measureText(t).width;
      if (tw > maxW - S * 0.1) {
        const k = (maxW - S * 0.1) / tw;
        if (S * 0.2 * k < S * 0.14) { try { t = Array.from(t)[0].toLocaleUpperCase(NKI.lang); } catch (_) { t = Array.from(t)[0]; } g.font = fnt(S * 0.2); tw = g.measureText(t).width; }
        else { fs = S * 0.2 * k; g.font = fnt(fs); tw = g.measureText(t).width; }
      } else fs = S * 0.2;
      lb = t; bw = Math.max(S * 0.34, Math.min(maxW, tw + S * 0.12));
    }
    const bh = S * 0.22, bx = cx - bw / 2, by = cy + R * 0.42;
    g.fillStyle = PERIOD_COL[type] || '#888';
    g.strokeStyle = '#1a1008'; g.lineWidth = 1;
    g.beginPath(); g.roundRect ? g.roundRect(bx, by, bw, bh, 3) : g.rect(bx, by, bw, bh);
    g.fill(); g.stroke();
    g.fillStyle = '#fff'; g.font = `800 ${fs}px sans-serif`;
    g.fillText(lb, cx, by + bh / 2 + 0.5);
  }
  cv.title = `${PERIOD_JA[type] || ''} ${rank}位 ${M.name}メダル`;
  return cv;
}
export function medalShelf(entry, { compact = false, max = 12, scale = 1 } = {}) {
  const box = document.createElement('span');
  box.className = 'rk-medals';
  const list = (entry && entry.list) || [];
  if (!list.length) {
    const none = document.createElement('span');
    none.className = 'rk-medals-none';
    none.textContent = 'メダルなし';
    box.appendChild(none);
    return box;
  }
  list.slice(0, max).forEach((m) => box.appendChild(medalCanvas(m.type, m.rank, Math.round((compact ? 22 : 32) * scale))));
  return box;
}

/* ---------- タイトルのメダル表示 ----------
 * タイトルはランキングサーバーに一切つながない（アクセス増を避けるため）。今週の順位とメダルは「ランキング」を押して
 * 画面を開いたときに取得した結果を localStorage（新キー）へ保存しておき、タイトルではそれを表示するだけ。 */
const K_MENU = 'househouse-menu-rank-cache-v1';
function loadMenuCache() {
  try { const t = lsGet(K_MENU); return t ? JSON.parse(t) : null; } catch (_) { return null; }
}
function patchMenuCache(patch) {
  try {
    const me = rankIdentity();
    if (!me.id) return;
    const prev = loadMenuCache() || {};
    const out = prev.pid === me.id ? { ...prev } : { pid: me.id };
    Object.assign(out, patch, { t: Date.now() });
    lsSet(K_MENU, JSON.stringify(out));
  } catch (_) {}
}
/** ランキング画面で取得済みの応答を保存するだけ（追加の通信はしない）。歴代にはメダルがないので対象外。 */
function cacheWeekRank(r) {
  if (!r || !r.ok || r.period !== 'week' || r.key !== periodKeys().week) return;
  patchMenuCache({ week: r.key, total: Number(r.total) || 0, rank: r.me ? Number(r.me.rank) || 0 : 0 });
}
function cacheMedals(entry) {
  const n = {};
  for (const m of (entry && entry.list) || []) {
    if (!['day', 'week', 'month', 'year'].includes(m.type) || !(m.rank >= 1 && m.rank <= 3)) continue;
    const k = `${m.type}_${m.rank}`; n[k] = (n[k] || 0) + 1;
  }
  patchMenuCache({ medals: Object.entries(n).map(([k, c]) => { const [type, rank] = k.split('_'); return [type, Number(rank), c]; }) });
}
const TM_HINT_NOID = 'COM「ランカーレベル」でランキング参加';
const TM_HINT_NOCACHE = 'メダルはランキングで確認';
let _tmSig = '', _tmRO = null, _tmW = 0;
function tmFit(shelf) {
  const items = [...shelf.querySelectorAll('.tm-item')];
  if (!items.length) return;
  const right = () => shelf.getBoundingClientRect().right + 0.5;
  if (!shelf.getBoundingClientRect().width) return; // 画面に出ていないときは測れない
  let hidden = 0;
  while (items.length > 1 && items[items.length - 1].getBoundingClientRect().right > right()) { items.pop().remove(); hidden++; }
  if (!hidden) return;
  const more = document.createElement('span'); more.className = 'tm-more'; more.textContent = '+' + hidden; shelf.appendChild(more);
  while (items.length > 1 && more.getBoundingClientRect().right > right()) { items.pop().remove(); hidden++; more.textContent = '+' + hidden; }
}
/** タイトルのメダル欄を、保存済みの記録から描き直す（通信なし）。 */
export function refreshTitleMedals(force) {
  const strip = $('title-medals');
  if (!strip) return;
  const me = rankIdentity();
  const c = loadMenuCache();
  const valid = !!(c && me.id && c.pid === me.id);
  const curWeek = periodKeys().week;
  let rankTxt = '今週 ―';
  if (valid && c.week === curWeek && c.total != null) rankTxt = c.rank ? `今週 ${c.total}人中${c.rank}位` : `今週 未参加（${c.total}人参加中）`;
  const medals = valid && Array.isArray(c.medals) ? c.medals : null;
  const sig = JSON.stringify([me.nickname, !!me.id, rankTxt, medals, Math.round(strip.clientWidth / 8), window.NKI18N && window.NKI18N.lang]);
  if (!force && sig === _tmSig) return;
  _tmSig = sig;
  const nickEl = $('tm-nick');
  if (nickEl) {
    nickEl.textContent = me.nickname || DEFAULT_NICK;
    if ((me.nickname || DEFAULT_NICK) === DEFAULT_NICK) nickEl.removeAttribute('data-nk-noi18n'); else nickEl.setAttribute('data-nk-noi18n', '');
  }
  const rkEl = $('tm-rank');
  if (rkEl) { rkEl.textContent = rankTxt; rkEl.classList.toggle('in', /人中/.test(rankTxt)); }
  const shelf = $('tm-shelf');
  if (!shelf) return;
  const note = (t) => { const e = document.createElement('span'); e.className = 'tm-none'; e.textContent = t; return e; };
  strip.classList.toggle('has-hint', !me.id || !medals || !medals.length);
  if (!_tmRO && typeof ResizeObserver !== 'undefined') {
    // 翻訳後の文字幅や画面サイズが変わって棚の幅が変わったら、はみ出すメダルを「+n」にまとめ直す
    _tmRO = new ResizeObserver(() => { const w = Math.round(shelf.clientWidth); if (Math.abs(w - _tmW) > 1) { _tmW = w; refreshTitleMedals(true); } });
    _tmRO.observe(shelf);
  }
  _tmW = Math.round(shelf.clientWidth);
  if (!me.id) { shelf.replaceChildren(note(TM_HINT_NOID)); return; }
  if (!medals) { shelf.replaceChildren(note(TM_HINT_NOCACHE)); return; }
  if (!medals.length) { shelf.replaceChildren(note('メダルなし')); return; }
  const ORDER = { year: 0, month: 1, week: 2, day: 3 };
  const list = medals.filter((m) => m[0] in ORDER).sort((a, b) => (ORDER[a[0]] - ORDER[b[0]]) || (a[1] - b[1])).slice(0, 8);
  const frag = document.createDocumentFragment();
  for (const [type, rank, n] of list) {
    const it = document.createElement('span'); it.className = 'tm-item';
    it.appendChild(medalCanvas(type, rank, 28));
    if (n > 1) { const b = document.createElement('b'); b.className = 'tm-n'; b.textContent = '×' + n; it.appendChild(b); }
    frag.appendChild(it);
  }
  shelf.replaceChildren(frag);
  requestAnimationFrame(() => tmFit(shelf));
}
if (typeof window !== 'undefined') {
  let _tmT = 0;
  window.addEventListener('resize', () => { clearTimeout(_tmT); _tmT = setTimeout(() => { try { refreshTitleMedals(true); } catch (_) {} }, 150); });
}

/* ---------- streak / HUD / result UI ---------- */
/** true only during a ランカーレベル match (the only difficulty counted for the ranking): HUD streak + あと1勝 banner. */
let _rankCtx = false;
export function setRankContext(on) { _rankCtx = !!on; }
export function refreshStreakUi() {
  ensureRankFxStyle();
  try { refreshTitleMedals(); } catch (_) {}
  const s = loadStreak();
  const title = $('title-streak');
  if (title) {
    const run = streakStatusText(s);
    if (run) {
      title.textContent = run;
      title.classList.add('has-run');
      title.classList.remove('hidden');
    } else {
      const best = s.bestStreak ? `　最高連勝 ${s.bestStreak}` : '';
      title.textContent = `連勝 ${s.streak}${best}`;
      title.classList.remove('has-run');
      title.classList.remove('hidden');
    }
    title.classList.toggle('almost', s.streak === 2);
  }
  const match = $('match-streak');
  if (match) {
    match.textContent = `連勝 ${s.streak}`;
    match.classList.toggle('almost', s.streak === 2);
    match.classList.toggle('hidden', !_rankCtx);
  }
}

/** When the result overlay (with the unregistered notice) is taller than the screen, tighten spacing in up to two steps so every button stays visible. */
export function fitResultOverlay() {
  const ov = $('result-overlay');
  if (!ov) return;
  const run = () => {
    if (!ov.classList.contains('show') || !ov.classList.contains('fit-rank')) { ov.classList.remove('pend-tight', 'pend-tighter', 'pend-nomap'); return; }
    ov.classList.remove('pend-tight', 'pend-tighter', 'pend-nomap');
    // 敗北画面は「相手の宝箱」の枠が縮んで中身がはみ出すことがあるので、それも「収まっていない」とみなす
    const cr = $('result-chest-reveal');
    const tooTall = () => ov.scrollHeight > ov.clientHeight + 1 || (!!cr && cr.offsetParent !== null && cr.scrollHeight > cr.clientHeight + 1);
    if (!tooTall()) return;
    ov.classList.add('pend-tight');
    if (!tooTall()) return;
    ov.classList.add('pend-tighter');
    if (!tooTall()) return;
    ov.classList.add('pend-nomap');
  };
  run();
  requestAnimationFrame(() => { run(); setTimeout(run, 350); setTimeout(run, 1200); });
}
if (typeof window !== 'undefined') window.addEventListener('resize', () => { try { fitResultOverlay(); } catch (_) {} });

/** Result screen: the result could not be registered (no account / no token / server busy). It is saved on this device. */
export const PEND_MSG = {
  fail: '⚠ ランキングに登録できませんでした',
  saved: 'この対戦の結果は端末に保存しました。通信できる状態になると自動で再登録します。',
  btn: '↻ もう一度登録する',
  busy: '登録中…',
  ok: '✓ 端末に保存していた結果をランキングに登録しました',
  still: 'まだ登録できません。結果は端末に保存されているので、あとでもう一度お試しください。',
};
function paintPendingBlock(wrap, sv) {
  const box = document.createElement('div');
  box.className = 'rr-pend';
  box.dataset.key = sv.key;
  wrap.appendChild(box);
  const ovEl = $('result-overlay');
  const setPend = (on) => { if (ovEl) ovEl.classList.toggle('has-pend', !!on); fitResultOverlay(); };
  const line = (cls, text) => { const d = document.createElement('div'); d.className = cls; d.textContent = text; box.appendChild(d); return d; };
  const done = (last) => {
    box.innerHTML = '';
    line('rr-pend-ok', PEND_MSG.ok);
    if (last && last.windowMs && last.rank) line('rr-rank', '記録を登録しました！ 歴代 ' + last.rank + '位');
    setPend(true);
  };
  if (!pendingHas(sv.key)) { done(null); return; }
  setPend(true);
  line('rr-pend-fail', PEND_MSG.fail);
  line('rr-pend-note', PEND_MSG.saved);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-ghost btn-compact rr-pend-btn';
  btn.textContent = PEND_MSG.btn;
  box.appendChild(btn);
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = PEND_MSG.busy;
    let r = null;
    try { r = await retryPendingNow(); } catch (_) {}
    if (!pendingHas(sv.key)) { done(r && r.last); return; }
    const old = box.querySelector('.rr-pend-still');
    if (!old) { const d = document.createElement('div'); d.className = 'rr-pend-still'; d.textContent = PEND_MSG.still; box.insertBefore(d, btn); }
    btn.disabled = false;
    btn.textContent = PEND_MSG.btn;
    fitResultOverlay();
  });
}

export function paintResultRank(info, { won, com } = {}) {
  const wrap = $('result-rank');
  if (!wrap) return;
  const ovEl = $('result-overlay');
  if (ovEl) ovEl.classList.remove('has-pend', 'pend-tight', 'pend-tighter', 'pend-nomap', 'fit-rank');
  if (!com) { wrap.classList.add('hidden'); wrap.innerHTML = ''; return; }
  wrap.classList.remove('hidden');
  if (ovEl) ovEl.classList.add('fit-rank');
  const s = loadStreak();
  wrap.innerHTML = '';
  const add = (cls, text) => { const d = document.createElement('div'); d.className = cls; d.textContent = text; wrap.appendChild(d); };
  if (info && info.searchMs != null) add('rr-time', '探索時間 ' + formatRankTime(info.searchMs));
  add('rr-streak', s.bestStreak ? ('連勝 ' + s.streak + '　最高連勝 ' + s.bestStreak) : ('連勝 ' + s.streak));
  const w = (info && info.windowMs != null) ? info.windowMs : s.lastWindowMs;
  const run = streakRunMs(s);
  if (won && s.streak >= 1 && run != null) {
    if (s.streak === 1) add('rr-window', `1試合勝利中（あと2勝でランキング記録）合計 ${formatRankTime(run)}`);
    else if (s.streak === 2) add('rr-window', `2連勝中 合計 ${formatRankTime(run)}`);
    else if (s.streak === 3) add('rr-window', '3連勝合計 ' + formatRankTime(w != null ? w : run));
    else add('rr-window', `${s.streak}連勝中 直近3勝合計 ${formatRankTime(w != null ? w : run)}`);
  }
  if (info && info.server) {
    const sv = info.server;
    if (sv.pending && sv.key) paintPendingBlock(wrap, sv);
    else if (sv.updated && sv.rank) add('rr-rank-hit', '自己ベスト更新！ 歴代 ' + sv.rank + '位');
    else if (sv.windowMs && sv.rank) add('rr-rank', '記録を登録しました！ 歴代 ' + sv.rank + '位');
    else if (sv.message) add('rr-msg', sv.message);
  }
  // あと1勝 banner
  const almost = $('result-almost');
  if (almost) {
    if (won && s.streak === 2) {
      almost.classList.remove('hidden');
      almost.classList.add('show');
      almost.textContent = 'あと1勝でランキング挑戦！';
    } else {
      almost.classList.add('hidden');
      almost.classList.remove('show');
    }
  }
  const sv = info && info.server;
  const isPb = !!(info && info.isPb) || !!(sv && sv.updated);
  const windowForPb = (w != null) ? w : (sv && sv.windowMs);
  if (won && s.streak >= 3 && isPb && windowForPb != null) {
    celebrateRecord({
      windowMs: windowForPb,
      prevBestMs: info && info.prevBestMs,
      isFirst: !info || info.prevBestMs == null,
      rank: sv && sv.rank,
      updated: true,
    });
  } else if (sv && sv.windowMs && sv.rank && !isPb) {
    celebrateRecord({ windowMs: sv.windowMs, rank: sv.rank, updated: false });
  }
  fitResultOverlay();
}

export function showAlmostMatchBanner() {
  const s = loadStreak();
  const el = $('match-almost');
  if (!el) return;
  if (!_rankCtx || s.streak !== 2) { el.classList.add('hidden'); el.classList.remove('show'); return; }
  el.textContent = 'あと1勝でランキング挑戦！';
  el.classList.remove('hidden');
  el.classList.add('show');
  clearTimeout(showAlmostMatchBanner._t);
  showAlmostMatchBanner._t = setTimeout(() => { el.classList.remove('show'); el.classList.add('hidden'); }, 2800);
}

function pbCelebrateMessage(opts) {
  const sv = opts || {};
  const rank = sv.rank;
  const time = sv.windowMs != null ? formatRankTime(sv.windowMs) : '';
  const first = !!(sv.isFirst || (sv.updated && sv.prevBestMs == null));
  const pb = !!(sv.updated || sv.isFirst || (sv.prevBestMs != null && sv.windowMs != null && sv.windowMs < sv.prevBestMs));
  if (pb && time) {
    if (first) {
      return rank ? `自己ベスト更新！ 初記録 ${time}  歴代 ${rank}位` : `自己ベスト更新！ 初記録 ${time}`;
    }
    const delta = (sv.prevBestMs != null && sv.windowMs != null && sv.prevBestMs > sv.windowMs)
      ? formatRankTime(sv.prevBestMs - sv.windowMs)
      : '';
    if (delta && rank) return `自己ベスト更新！ ${time}（-${delta}）  歴代 ${rank}位`;
    if (delta) return `自己ベスト更新！ ${time}（-${delta}）`;
    return rank ? `自己ベスト更新！ ${time}  歴代 ${rank}位` : `自己ベスト更新！ ${time}`;
  }
  if (rank) return `記録を登録しました！ 歴代 ${rank}位`;
  return '記録を登録しました！';
}

function celebrateRecord(sv) {
  ensureRankFxStyle();
  const el = $('rank-celebrate');
  if (!el) return;
  const opts = sv || {};
  const pb = !!(opts.updated || opts.isFirst);
  const msg = pbCelebrateMessage(opts);
  const key = [opts.windowMs, opts.prevBestMs, opts.rank, pb ? 'pb' : 'reg'].join(':');
  const same = celebrateRecord._key === key && el.classList.contains('show');
  const onlyRankUpdate = celebrateRecord._key && String(celebrateRecord._key).startsWith(String(opts.windowMs) + ':') && el.classList.contains('show');
  const msgEl = () => {
    let m = el.querySelector('.pb-msg');
    if (!m) {
      el.textContent = '';
      m = document.createElement('div');
      m.className = 'pb-msg';
      el.appendChild(m);
    }
    m.textContent = msg;
  };
  if (same || onlyRankUpdate) {
    msgEl();
    celebrateRecord._key = key;
    return;
  }
  celebrateRecord._key = key;
  el.textContent = '';
  el.classList.remove('hidden');
  el.classList.toggle('pb-burst', pb);
  el.classList.add('show');
  if (pb) {
    const flash = document.createElement('div');
    flash.className = 'pb-screen-flash';
    el.appendChild(flash);
    const sparks = document.createElement('div');
    sparks.className = 'pb-sparks';
    sparks.setAttribute('aria-hidden', 'true');
    const n = 12;
    for (let i = 0; i < n; i++) {
      const sp = document.createElement('i');
      const ang = (Math.PI * 2 * i) / n + (i % 2 ? 0.2 : 0);
      const dist = 46 + (i % 3) * 18;
      sp.style.setProperty('--dx', Math.round(Math.cos(ang) * dist) + 'px');
      sp.style.setProperty('--dy', Math.round(Math.sin(ang) * dist - 8) + 'px');
      sp.style.animationDelay = (i * 18) + 'ms';
      sparks.appendChild(sp);
    }
    el.appendChild(sparks);
  }
  const text = document.createElement('div');
  text.className = 'pb-msg';
  text.textContent = msg;
  el.appendChild(text);
  clearTimeout(celebrateRecord._t);
  celebrateRecord._t = setTimeout(() => {
    el.classList.remove('show', 'pb-burst');
    celebrateRecord._key = null;
  }, pb ? 3400 : 2800);
}

function ensureRankFxStyle() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('hh-rank-fx-css')) return;
  const s = document.createElement('style');
  s.id = 'hh-rank-fx-css';
  s.textContent = [
    '#screen-title .title-streak.has-run{white-space:normal;line-height:1.25;padding:0 6px;max-width:100%;overflow-wrap:anywhere;font-size:clamp(0.66rem,2vh,0.86rem);letter-spacing:0.02em}',
    '#rank-celebrate{white-space:normal;line-height:1.3;max-width:min(92%,24rem);padding:10px 14px}',
    '#rank-celebrate .pb-msg{position:relative;z-index:1}',
    '#rank-celebrate.pb-burst{animation:celebPop .45s cubic-bezier(.2,1.6,.4,1) both,pbGlow 1.1s ease-out}',
    '@keyframes pbGlow{0%{box-shadow:0 0 0 0 rgba(255,224,138,.95),0 0 48px #ffe08a;background:rgba(255,246,200,.96);color:#3a2208}40%{box-shadow:0 0 36px 8px rgba(255,210,80,.65),0 0 80px rgba(255,210,80,.35)}100%{box-shadow:0 0 28px rgba(255,210,80,.8)}}',
    '#rank-celebrate .pb-screen-flash{position:fixed;inset:0;z-index:0;pointer-events:none;background:radial-gradient(circle at 50% 40%,rgba(255,236,160,.55),transparent 62%);animation:pbFlash .55s ease-out both}',
    '@keyframes pbFlash{0%{opacity:1}100%{opacity:0}}',
    '#rank-celebrate .pb-sparks{position:absolute;left:50%;top:50%;width:0;height:0;z-index:0;pointer-events:none}',
    '#rank-celebrate .pb-sparks i{position:absolute;left:0;top:0;width:7px;height:7px;margin:-3px;border-radius:50%;background:radial-gradient(circle at 30% 30%,#fff,#ffe08a 55%,#f0b429);box-shadow:0 0 8px #ffe08a;animation:pbSpark .85s ease-out forwards}',
    '@keyframes pbSpark{0%{transform:translate(0,0) scale(1);opacity:1}100%{transform:translate(var(--dx),var(--dy)) scale(0.15);opacity:0}}',
    '@media (prefers-reduced-motion:reduce){#rank-celebrate.pb-burst{animation:none}#rank-celebrate .pb-sparks,#rank-celebrate .pb-screen-flash{display:none}}',
  ].join('\n');
  document.head.appendChild(s);
}

/* ---------- ranking screen ---------- */
let rkState = { period: 'week', key: null };

function setRkMsg(text, kind) {
  const el = $('rk-nick-msg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'rk-nick-msg' + (kind ? ' ' + kind : '');
}

/* 各プレイヤーのメダル: 画面に入った行だけ /medals?ids=（最大4人ずつ・同時2件まで）で取得し、開いている間は使い回す */
const rkMedalCache = new Map(); // pid -> entry
const rkMedalWait = new Set();
let rkMedalIO = null, rkMedalBusy = 0;
function rkPaintMedals(el) {
  const e = rkMedalCache.get(el.dataset.pid);
  if (!e || el.dataset.done) return;
  el.dataset.done = '1';
  const n = {};
  for (const m of e.list || []) {
    if (!['day', 'week', 'month', 'year'].includes(m.type) || !(m.rank >= 1 && m.rank <= 3)) continue;
    const k = `${m.type}_${m.rank}`; n[k] = (n[k] || 0) + 1;
  }
  const ORDER = { year: 0, month: 1, week: 2, day: 3 };
  const list = Object.entries(n).map(([k, c]) => { const [t, r] = k.split('_'); return [t, Number(r), c]; })
    .sort((a, b) => (ORDER[a[0]] - ORDER[b[0]]) || (a[1] - b[1]));
  if (!list.length) { el.remove(); return; }
  for (const [type, rank, c] of list.slice(0, 5)) {
    const it = document.createElement('span'); it.className = 'tm-item';
    it.appendChild(medalCanvas(type, rank, 22));
    if (c > 1) { const b = document.createElement('b'); b.className = 'tm-n'; b.textContent = '×' + c; it.appendChild(b); }
    el.appendChild(it);
  }
  if (list.length > 5) { const more = document.createElement('span'); more.className = 'tm-more'; more.textContent = '+' + (list.length - 5); el.appendChild(more); }
}
function rkPumpMedals() {
  while (rkMedalBusy < 2 && rkMedalWait.size) {
    const ids = [...rkMedalWait].slice(0, 4);
    ids.forEach((id) => rkMedalWait.delete(id));
    rkMedalBusy++;
    fetchMedals(ids).then((r) => {
      if (r && r.ok) for (const id of ids) rkMedalCache.set(id, (r.medals && r.medals[id]) || { list: [] });
    }).catch(() => {}).then(() => {
      rkMedalBusy--;
      document.querySelectorAll('#rk-list .rk-rowmedals[data-pid]:not([data-done])').forEach(rkPaintMedals);
      rkPumpMedals();
    });
  }
}
function rkWatchMedals(list, root) {
  if (rkMedalIO) rkMedalIO.disconnect();
  rkMedalWait.clear();
  const els = [...list.querySelectorAll('.rk-rowmedals[data-pid]')];
  const want = (el) => { if (rkMedalCache.has(el.dataset.pid)) rkPaintMedals(el); else rkMedalWait.add(el.dataset.pid); };
  if (typeof IntersectionObserver === 'undefined') { els.slice(0, 12).forEach(want); rkPumpMedals(); return; }
  rkMedalIO = new IntersectionObserver((ents) => {
    for (const en of ents) if (en.isIntersecting) { rkMedalIO.unobserve(en.target); const m = en.target.querySelector('.rk-rowmedals[data-pid]'); if (m) want(m); }
    rkPumpMedals();
  }, { root: root || null, rootMargin: '200px 0px' });
  els.forEach((el) => rkMedalIO.observe(el.closest('li') || el));
}

let rkSeq = 0; // 最新の描画だけが画面を更新する（ニックネーム変更前に飛んだ古い応答が、変更後の画面を古い名前で上書きしないように）
async function renderRanking() {
  const seq = ++rkSeq;
  const label = $('rk-label');
  const sub = $('rk-sub');
  const list = $('rk-list');
  const meBox = $('rk-me');
  if (!list) return;
  list.innerHTML = '<li class="rk-loading">読み込み中…</li>';
  const period = rkState.period;
  const cur = periodKeys()[period];
  const key = period === 'alltime' ? null : (rkState.key || cur);
  if (label) label.textContent = periodLabel(period, key || '');
  if (sub) sub.textContent = period === 'alltime' ? '短いほど上位（3連勝の探索時間合計）' : (key === cur ? '集計中（短いほど上位）' : '終了済み');
  document.querySelectorAll('#screen-ranking .rk-period .rk-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.period === period);
  });
  const r = await fetchRanking(period, key);
  cacheWeekRank(r); // タイトル用の保存（追加の通信なし）
  if (seq !== rkSeq) return; // もっと新しい描画が始まっている（古い応答は捨てる）
  if (!r.ok) {
    list.innerHTML = `<li class="rk-err">${r.message || '読み込みに失敗しました'}</li>`;
    if (meBox) meBox.textContent = '―';
    return;
  }
  if (r.period === 'alltime' && r.open === false) {
    list.innerHTML = '<li class="rk-err">歴代ランキングはまだ始まっていません</li>';
    if (meBox) meBox.textContent = '―';
    return;
  }
  const meId = rankIdentity();
  const myId = meId.id;
  list.innerHTML = '';
  if (!r.top || !r.top.length) {
    const li = document.createElement('li');
    li.className = 'rk-empty';
    li.textContent = 'まだ記録がありません。ランカーレベルで3連勝すると載ります。';
    list.appendChild(li);
  } else {
    r.top.forEach((row) => {
      const li = document.createElement('li');
      const rank = Number(row.rank) || 0;
      li.className = 'rk-row'
        + (row.id === myId ? ' mine me' : '')
        + (rank === 1 ? ' top1' : rank === 2 ? ' top2' : rank === 3 ? ' top3' : rank && rank <= 10 ? ' top10' : '');
      const pos = document.createElement('span');
      pos.className = 'rk-pos';
      if (rank === 1) {
        const crown = document.createElement('i');
        crown.className = 'rk-crown';
        crown.setAttribute('aria-hidden', 'true');
        crown.textContent = '👑';
        pos.appendChild(crown);
      }
      const num = document.createElement('span');
      num.className = 'rk-pos-n';
      num.textContent = String(row.rank);
      pos.appendChild(num);
      const name = document.createElement('span');
      name.className = 'rk-name';
      const nt = document.createElement('span');
      nt.className = 'rk-nm-t';
      // 自分の行は端末の（サーバー確定済み）最新名を使う。name/nick も見る（本番は nickname）
      const nick = (row.id === myId && meId.nickname
        ? meId.nickname
        : (row.nickname || row.name || row.nick)) || DEFAULT_NICK;
      nt.textContent = nick;
      if (Array.from(String(nick)).length <= 2) nt.classList.add('rk-nm-short');
      if (row.id === myId) {
        const you = document.createElement('small');
        you.className = 'rk-you';
        you.textContent = '（あなた）';
        nt.appendChild(you);
      }
      name.appendChild(nt);
      if (/^h[0-9a-f]{24}$/.test(String(row.id || ''))) {
        const md = document.createElement('span');
        md.className = 'rk-rowmedals'; md.dataset.pid = row.id;
        name.appendChild(md);
      }
      const score = document.createElement('span');
      score.className = 'rk-score';
      score.textContent = formatRankTime(row.ms);
      if (row.years && row.years.length) {
        const ys = document.createElement('small');
        ys.className = 'rk-years';
        ys.textContent = row.years.join(', ');
        score.appendChild(ys);
      }
      li.append(pos, name, score);
      list.appendChild(li);
    });
  }
  rkWatchMedals(list, $('rk-scroll'));
  if (meBox) {
    meBox.classList.toggle('has-me', !!r.me);
    meBox.classList.toggle('no-me', !r.me);
    if (r.me) meBox.textContent = `あなたの順位　${r.me.rank}位　/　${r.total}人中　${formatRankTime(r.me.ms)}`;
    else meBox.textContent = r.total ? `あなたの記録はまだありません（参加 ${r.total}人）` : 'あなたの記録はまだありません';
  }
  // medals for me
  const shelf = $('rk-my-medals');
  if (shelf && myId) {
    const med = await fetchMedals([myId]);
    if (med && med.ok) cacheMedals(med.medals && med.medals[myId]);
    if (seq !== rkSeq) return;
    shelf.innerHTML = '';
    if (med.ok && med.medals && med.medals[myId]) shelf.appendChild(medalShelf(med.medals[myId], { scale: 1.05 }));
  }
  const sc = $('rk-scroll');
  if (sc) requestAnimationFrame(() => attachScrollHint(sc));
}

export async function openRanking() {
  showScreen('screen-ranking');
  rkState.period = 'week';
  rkState.key = periodKeys().week;
  const input = $('rk-nick-input');
  if (input) input.value = rankIdentity().nickname || '';
  setRkMsg('');
  const en = await ensurePlayer();
  if (en.ok && en.adjusted) setRkMsg(DUP_MSG, 'ok');
  else if (!en.ok) setRkMsg(en.message || FAIL_MSG, 'err');
  if (input && en.ok && en.nickname) input.value = en.nickname;
  const rp = pendingCount() ? retryPendingNow().catch(() => null) : null; // opening the ranking = explicit: no throttle
  await renderRanking();
  paintPendingMsg(rp);
}

/** Ranking screen: tell the player about results still saved on this device (and when they were just registered). */
const RK_PEND = {
  saved: '端末に保存された未登録の対戦結果があります。通信できる状態で、ランキングを開き直すと再登録します。',
  sent: '✓ 端末に保存していた結果をランキングに登録しました',
};
async function paintPendingMsg(p) {
  let r = null;
  try { r = await p; } catch (_) {}
  if (!document.getElementById('screen-ranking') || !document.getElementById('screen-ranking').classList.contains('active')) return;
  if (pendingCount() > 0) setRkMsg(RK_PEND.saved, 'err');
  else if (r && r.sent > 0) { setRkMsg(RK_PEND.sent, 'ok'); renderRanking(); }
}

export function bindRankingUi() {
  ensureRankFxStyle();
  document.querySelectorAll('#screen-ranking .rk-period .rk-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      rkState.period = btn.dataset.period;
      rkState.key = rkState.period === 'alltime' ? null : periodKeys()[rkState.period];
      renderRanking();
    });
  });
  const prev = $('btn-rk-prev');
  const next = $('btn-rk-next');
  if (prev) prev.addEventListener('click', () => {
    if (rkState.period === 'alltime') return;
    const cur = periodKeys()[rkState.period];
    const key = rkState.key || cur;
    rkState.key = shiftKey(rkState.period, key, -1);
    renderRanking();
  });
  if (next) next.addEventListener('click', () => {
    if (rkState.period === 'alltime') return;
    const cur = periodKeys()[rkState.period];
    const key = rkState.key || cur;
    const nxt = shiftKey(rkState.period, key, 1);
    // don't go into the future
    if (nxt > cur) return;
    rkState.key = nxt;
    renderRanking();
  });
  const save = $('btn-rk-nick-save');
  if (save) save.addEventListener('click', async () => {
    const input = $('rk-nick-input');
    const r = await setNickname(input ? input.value : '');
    if (r.ok) {
      if (input) input.value = r.nickname;
      setRkMsg(r.adjusted ? DUP_MSG : '変更しました', 'ok');
      renderRanking();
    } else setRkMsg(r.message || FAIL_MSG, 'err');
  });
  const back = () => { showScreen('screen-title'); refreshStreakUi(); };
  document.querySelectorAll('[data-back="btn-ranking-back"], #btn-ranking-back').forEach((b) => {
    b.addEventListener('click', back);
  });
  const samples = $('rk-medal-sample');
  if (samples && !samples.childElementCount) {
    ['day', 'week', 'month', 'year'].forEach((t) => {
      [1, 2, 3].forEach((r) => samples.appendChild(medalCanvas(t, r, 34)));
    });
  }
}

/** Debug hook (?debug=1 only): simulate COM wins/losses against the test API path the client already uses. */
export function installDebugHook(applySearchMs) {
  if (typeof location === 'undefined' || !/[?&]debug=1\b/.test(location.search)) return;
  window.__hhRankDebug = {
    RANK_API,
    identity: rankIdentity,
    loadStreak,
    formatRankTime,
    applyComResult,
    beginComRankMatch,
    submitComResult,
    retryPendingNow,
    pendingCount,
    fetchRanking,
    setNickname,
    ensurePlayer,
    /** Simulate one finished COM match (does not play the game). Uses a real token if registered. */
    async simulateMatch(won, ms) {
      const start = await beginComRankMatch();
      if (!start.ok) return { start };
      // Wait so wall clock clears MIN_WALL_MS
      await new Promise((res) => setTimeout(res, 650));
      const local = applyComResult(!!won, ms);
      const server = await submitComResult(!!won, ms);
      return { start, local, server };
    },
  };
  if (typeof applySearchMs === 'function') window.__hhRankDebug.applySearchMs = applySearchMs;
}
