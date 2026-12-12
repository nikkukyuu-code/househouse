/* トリックハウスバトル — リプレイ（端末内保存）
 *
 * 記録: 対戦中に redrawMatchView() が使う「描画用の状態」（両プレイヤーの位置・発動済みの罠・演出 fx・拡大演出・
 *       スローモーション・宝箱アラーム・落下表示・時計 performance.now）と、対戦画面の DOM 部分（体力ハート・
 *       階バッジ・落とし穴演出・フラッシュ・決着バナー・あと1勝バナー・画面のクラス）を約30回/秒、
 *       「前のコマからの差分」（5秒ごとに全量のキーフレーム）として gzip（CompressionStream）でその場で圧縮し、
 *       対戦が終わったら IndexedDB（hh-replay）に保存する。
 * 再生: 対戦画面（#screen-match）をそのまま使い、保存した状態を同じ redrawMatchView() に渡して描く
 *       （時計 performance.now も記録時の値に合わせる）。DOM は差分だけ書き換えるので CSS 演出もそのまま動く。
 *       ゲームの処理（罠・宝箱・PT・勝率・ランキング・対戦数・訪問ログの対戦・セーブデータ）は一切動かない。
 * 保存: 履歴は最新3件（4件目で一番古いものを削除）、ベストプレイは7件まで（履歴からコピー、手動削除）。
 * 文言: 日本語で書き、ページの i18n（../i18n/*.js）が17言語に訳す。
 */

/* ---------------- texts (Japanese; translated by the page i18n dictionaries) ---------------- */
export const J = {
  title: 'リプレイ', titleH: '🎬 リプレイ',
  desc: 'リプレイはこの端末に保存されます（履歴は最新3件まで自動保存）',
  tabH: '履歴（最大3件）', tabB: 'ベストプレイ（最大7件）',
  emptyH: 'まだ履歴はありません。対戦が終わると自動で保存されます。',
  emptyB: 'ベストプレイはまだありません。履歴か対戦結果の画面から保存できます。',
  play: '▶ 再生', toBest: '★ ベストに保存', inBest: '★ 保存済み', del: '削除', delQ: '本当に削除？',
  full: 'ベストプレイがいっぱいです（7件）。不要なものを削除してから保存してください。',
  savedOk: 'ベストプレイに保存しました', deleted: '削除しました',
  noDb: 'この端末（ブラウザ）ではリプレイを保存できません', loadNg: 'リプレイを読み込めませんでした', saveNg: 'リプレイを保存できませんでした',
  normal: '普通レベル', strong: 'ランカーレベル', pvp: 'オンライン対戦', local: '2人対戦',
  win: '勝ち', lose: '負け', life: '体力', back: '◀ 戻る', toTitle: 'タイトルへ', menu: 'メニューへ',
  q: '🎬 リプレイを見ますか？', watch: '▶ リプレイを見る', saveBest: '★ ベストプレイに保存', saving: 'リプレイを保存中…',
  loading: '読み込み中…', exit: '✕ 終了', ended: 'リプレイ終了', again: '↻ もう一度見る', list: 'リプレイ一覧',
  aPlay: '再生', aPause: '一時停止', aSpeed: '再生速度', aSeek: '再生位置',
};
const tr = (k) => J[k] || k;

/* ---------------- storage (IndexedDB: meta + data stores) ---------------- */
const DB_NAME = 'hh-replay', DB_VER = 1;
export const HIST_MAX = 3, BEST_MAX = 7;
let _dbp = null;
function db() {
  if (_dbp) return _dbp;
  _dbp = new Promise((res, rej) => {
    let r;
    try { if (typeof indexedDB === 'undefined' || !indexedDB) throw new Error('no indexedDB'); r = indexedDB.open(DB_NAME, DB_VER); } catch (e) { rej(e); return; }
    r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'id' }); if (!d.objectStoreNames.contains('data')) d.createObjectStore('data'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error || new Error('idb open failed'));
    r.onblocked = () => rej(new Error('idb blocked'));
  });
  _dbp.catch(() => { _dbp = null; });
  return _dbp;
}
function run(stores, mode, body) {
  return db().then((d) => new Promise((res, rej) => {
    let t;
    try { t = d.transaction(stores, mode); } catch (e) { rej(e); return; }
    const box = {};
    t.oncomplete = () => res(box.v);
    t.onerror = () => rej(t.error || new Error('idb error'));
    t.onabort = () => rej(t.error || new Error('idb abort'));
    try { body(t, box); } catch (e) { try { t.abort(); } catch (_) {} rej(e); }
  }));
}
const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const Store = {
  list() { return run(['meta'], 'readonly', (t, box) => { const q = t.objectStore('meta').getAll(); q.onsuccess = () => { box.v = (q.result || []).sort((a, b) => (b.at || 0) - (a.at || 0)); }; }); },
  getData(id) { return run(['data'], 'readonly', (t, box) => { const q = t.objectStore('data').get(id); q.onsuccess = () => { box.v = q.result; }; }); },
  getMeta(id) { return run(['meta'], 'readonly', (t, box) => { const q = t.objectStore('meta').get(id); q.onsuccess = () => { box.v = q.result; }; }); },
  remove(id) { return run(['meta', 'data'], 'readwrite', (t) => { t.objectStore('meta').delete(id); t.objectStore('data').delete(id); }); },
  async addHistory(meta, data) {
    const id = newId('h');
    await run(['meta', 'data'], 'readwrite', (t) => { t.objectStore('data').put(data, id); t.objectStore('meta').put({ ...meta, id, kind: 'hist' }); });
    const all = await Store.list();
    const hist = all.filter((m) => m.kind === 'hist');
    for (const m of hist.slice(HIST_MAX)) { try { await Store.remove(m.id); } catch (_) {} }
    return id;
  },
  async saveBest(id) {
    const all = await Store.list();
    const best = all.filter((m) => m.kind === 'best');
    const dup = best.find((m) => m.src === id);
    if (dup) return { id: dup.id, dup: true };
    if (best.length >= BEST_MAX) { const e = new Error('full'); e.code = 'full'; throw e; }
    const meta = all.find((m) => m.id === id);
    if (!meta) throw new Error('missing');
    const data = await Store.getData(id);
    if (data == null) throw new Error('missing data');
    const nid = newId('b');
    await run(['meta', 'data'], 'readwrite', (t) => { t.objectStore('data').put(data, nid); t.objectStore('meta').put({ ...meta, id: nid, kind: 'best', src: id, savedAt: Date.now() }); });
    return { id: nid, dup: false };
  },
};

/* ---------------- match-screen DOM capture / apply ---------------- */
const DOM_KEYS = ['Dsc', 'Dh0', 'Dh1', 'Dw0', 'Dw1', 'Dal', 'Deb'];
const SEP = '\u0002';
function matchEl() { return document.getElementById('screen-match'); }
function halves() { const m = matchEl(); return m ? m.querySelectorAll(':scope > .match-half') : []; }
function screenCls(m) { return [...m.classList].filter((c) => c !== 'screen' && c !== 'active' && c.indexOf('rp-') !== 0).join(' '); }
export function domCapture() {
  const m = matchEl(), o = {};
  if (!m) return o;
  o.Dsc = screenCls(m);
  const hs = halves();
  for (let i = 0; i < 2; i++) {
    const h = hs[i]; if (!h) continue;
    const hud = h.querySelector(':scope > .match-hud'); o['Dh' + i] = hud ? hud.innerHTML : '';
    const w = h.querySelector(':scope > .match-canvas-wrap');
    if (w) { let s = w.className + SEP; for (const c of w.children) if (c.tagName !== 'CANVAS') s += c.outerHTML; o['Dw' + i] = s; }
  }
  const al = document.getElementById('match-almost'); o.Dal = al ? al.outerHTML : '';
  const eb = document.getElementById('end-banner'); o.Deb = eb ? eb.outerHTML : '';
  return o;
}
function parse(html) { const t = document.createElement('template'); t.innerHTML = html; return t.content; }
function sameNode(a, b) { return a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a.nodeType !== 1 || (a.id || '') === (b.id || '')); }
function morphAttrs(a, b) {
  for (const at of [...a.attributes]) if (!b.hasAttribute(at.name)) a.removeAttribute(at.name);
  for (const at of b.attributes) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
}
function morphNode(a, b) {
  if (a.nodeType === 3 || a.nodeType === 8) { if (a.data !== b.data) a.data = b.data; return; }
  if (a.nodeName === 'CANVAS') return;
  morphAttrs(a, b);
  morphKids(a, b, false);
}
function morphKids(pa, pb, skipCanvas) {
  const f = (n) => !(skipCanvas && n.nodeName === 'CANVAS');
  const A = [...pa.childNodes].filter(f), B = [...pb.childNodes].filter(f);
  for (let i = 0; i < B.length; i++) {
    const a = A[i], b = B[i];
    if (a && sameNode(a, b)) morphNode(a, b);
    else { const n = document.importNode(b, true); if (a) pa.replaceChild(n, a); else pa.appendChild(n); }
  }
  for (let i = B.length; i < A.length; i++) A[i].remove();
}
function domApply(k, v) {
  if (v == null) return;
  const m = matchEl(); if (!m) return;
  try {
    if (k === 'Dsc') { for (const c of [...m.classList]) if (c !== 'screen' && c !== 'active' && c.indexOf('rp-') !== 0) m.classList.remove(c); for (const c of String(v).split(' ')) if (c) m.classList.add(c); return; }
    if (k === 'Dh0' || k === 'Dh1') { const h = halves()[+k[2]]; const hud = h && h.querySelector(':scope > .match-hud'); if (hud) morphKids(hud, parse(v), false); return; }
    if (k === 'Dw0' || k === 'Dw1') {
      const h = halves()[+k[2]]; const w = h && h.querySelector(':scope > .match-canvas-wrap'); if (!w) return;
      const i = v.indexOf(SEP); const cls = v.slice(0, i);
      if (w.className !== cls) w.className = cls;
      morphKids(w, parse(v.slice(i + 1)), true);
      return;
    }
    if (k === 'Dal' || k === 'Deb') {
      const e = document.getElementById(k === 'Dal' ? 'match-almost' : 'end-banner'); if (!e || !v) return;
      const n = parse(v).firstElementChild; if (n) morphNode(e, n);
    }
  } catch (_) { /* never break playback */ }
}

/* ---------------- recorder (used by game.js) ---------------- */
const HAS_GZ = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
const SAMPLE_MS = HAS_GZ ? 31 : 64; // ~30 fps (15 fps without native gzip)
const KEY_EVERY = 150;               // full keyframe every ~5 s (seek)
const MAX_FRAMES = 30 * 60 * 20;     // 20 min hard cap
const MAX_RAW = HAS_GZ ? 200e6 : 40e6;

export class ReplayRecorder {
  /** hooks: { snap() → draw state, header() → houses/skin, paused() → bool } */
  static create(hooks) { try { if (typeof indexedDB === 'undefined' || !indexedDB) return null; return new ReplayRecorder(hooks); } catch (_) { return null; } }
  constructor(hooks) {
    this.h = hooks; this.t0 = null; this.lastN = -1e9; this.n = 0; this.raw = 0; this.prev = Object.create(null);
    this.pausedMs = 0; this.pauseAt = null; this.lastT = 0;
    this.stopped = false; this.trunc = false; this.done = null; this.chunks = []; this.lines = []; this.gz = false;
    if (HAS_GZ) {
      try {
        const cs = new CompressionStream('gzip');
        this.w = cs.writable.getWriter();
        const rd = cs.readable.getReader();
        this.pump = (async () => { for (;;) { const { value, done } = await rd.read(); if (done) break; this.chunks.push(value); } })().catch(() => {});
        this.te = new TextEncoder();
        this.gz = true;
      } catch (_) { this.gz = false; }
    }
    this.push('H\t' + JSON.stringify(hooks.header()));
  }
  push(line) { this.raw += line.length + 1; if (this.gz) this.w.write(this.te.encode(line + '\n')).catch(() => {}); else this.lines.push(line); }
  /** Call once per rendered frame, right after the two boards were drawn (now = the time used for that draw). */
  frame(now, force = false) {
    if (this.stopped) return;
    try {
      if (now == null) now = performance.now();
      if (!force && this.h.paused()) { if (this.pauseAt == null) this.pauseAt = now; return; }
      if (this.pauseAt != null) { this.pausedMs += Math.max(0, now - this.pauseAt); this.pauseAt = null; }
      if (!force && now - this.lastN < SAMPLE_MS) return;
      if (this.n >= MAX_FRAMES || this.raw > MAX_RAW) { this.trunc = true; this.stopped = true; return; }
      if (this.t0 == null) this.t0 = now;
      this.lastN = now;
      const st = this.h.snap();
      st.n = now;
      Object.assign(st, domCapture());
      const key = this.n % KEY_EVERY === 0;
      const F = {};
      for (const k in st) { const j = JSON.stringify(st[k]); if (j === undefined) continue; if (key || this.prev[k] !== j) { this.prev[k] = j; F[k] = st[k]; } }
      const t = Math.max(this.lastT, Math.round(now - this.t0 - this.pausedMs));
      this.lastT = t;
      this.push(t + (key ? 'K' : '') + '\t' + JSON.stringify(F));
      this.n++;
      if (this.h.onSample) this.h.onSample(this.n - 1);
    } catch (e) { this.stopped = true; }
  }
  /** Match completed: store as newest history entry (keeps the latest 3). Resolves to the saved id. */
  finish(meta) {
    if (this.done) return this.done;
    try { this.frame(performance.now(), true); } catch (_) {}
    this.stopped = true;
    this.done = (async () => {
      if (!this.n) throw new Error('empty replay');
      let data, enc;
      if (this.gz) { await this.w.close(); await this.pump; data = await new Blob(this.chunks).arrayBuffer(); enc = 'gzip'; }
      else { data = this.lines.join('\n'); enc = 'raw'; }
      this.chunks = []; this.lines = [];
      const m = { ...meta, at: Date.now(), frames: this.n, durMs: this.lastT, enc, bytes: enc === 'gzip' ? data.byteLength : data.length, raw: this.raw, v: 1, trunc: this.trunc };
      return Store.addHistory(m, data);
    })();
    this.done.catch(() => {});
    return this.done;
  }
  abort() {
    this.stopped = true;
    if (this.gz && this.w && !this.done) { try { this.w.abort(); } catch (_) {} }
    this.chunks = []; this.lines = [];
  }
}

async function loadRec(meta, data) {
  let text;
  if (meta.enc === 'gzip') {
    if (!HAS_GZ) throw new Error('no gzip');
    text = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  } else text = String(data || '');
  const all = text.split('\n').filter((l) => l.length);
  if (!all.length || all[0].slice(0, 2) !== 'H\t') throw new Error('bad replay');
  const header = JSON.parse(all[0].slice(2));
  const lines = all.slice(1);
  const times = new Float64Array(lines.length), keys = new Uint8Array(lines.length);
  for (let i = 0; i < lines.length; i++) { const l = lines[i], tab = l.indexOf('\t'); times[i] = parseInt(l, 10) || 0; keys[i] = l.charCodeAt(tab - 1) === 75 ? 1 : 0; }
  if (!lines.length || !keys[0]) throw new Error('bad replay');
  return { header, lines, times, keys };
}

/* ---------------- shared UI helpers ---------------- */
const pad = (n) => String(n).padStart(2, '0');
function fmtDate(ms) { const d = new Date(ms); return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function fmtDur(sec) { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 60) + ':' + pad(sec % 60); }
function modeLabel(m) { if (!m) return ''; return tr(m.mode === 'strong' ? 'strong' : m.mode === 'pvp' ? 'pvp' : m.mode === 'local' ? 'local' : 'normal'); }
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function btn(cls, text, onClick) { const b = el('button', cls, text); b.type = 'button'; if (onClick) b.addEventListener('click', (e) => { e.preventDefault(); onClick(e); }); return b; }
/** shrink text until it fits its box (long translations, small phones) */
function fitText(e, min = 0.6) {
  if (!e || !e.isConnected) return;
  e.style.fontSize = '';
  const base = parseFloat(getComputedStyle(e).fontSize) || 14;
  let f = base;
  for (let i = 0; i < 12 && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) && f > base * min; i++) { f *= 0.92; e.style.fontSize = f.toFixed(1) + 'px'; }
}
function fitAll(root) { if (root) root.querySelectorAll('[data-rp-fit]').forEach((e) => fitText(e)); }
/** i18n translates text asynchronously (MutationObserver) → fit now and again after it ran */
function fitSoon(root) { requestAnimationFrame(() => fitAll(root)); setTimeout(() => fitAll(root), 120); setTimeout(() => fitAll(root), 400); }

const CSS = `
#screen-match.rp-mode .match-half{max-height:none;flex:1 1 0;pointer-events:none}
#screen-match.rp-mode .match-controls,#screen-match.rp-mode #result-overlay{display:none!important}
#screen-match.rp-mode #btn-help-match{visibility:hidden!important}
#screen-match.rp-paused .match-half *,#screen-match.rp-paused #end-banner,#screen-match.rp-paused #end-banner *,#screen-match.rp-paused #match-almost{animation-play-state:paused!important}
.rp-head{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:calc(4px + env(safe-area-inset-top,0px)) 8px 4px;background:linear-gradient(180deg,#2a0d10,#1a0a08);border-bottom:1px solid rgba(255,120,120,.35);min-height:30px;box-sizing:border-box;z-index:60;position:relative}
.rp-badge{flex:0 0 auto;display:flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;background:rgba(200,20,30,.88);border:1.5px solid #ffd2d2;color:#fff;font:900 12px/1.1 system-ui,sans-serif;letter-spacing:.12em;box-shadow:0 0 10px rgba(255,40,60,.6);pointer-events:none}
.rp-badge i{width:8px;height:8px;border-radius:50%;background:#fff;animation:rpBlink 1s steps(2,start) infinite}
@keyframes rpBlink{to{visibility:hidden}}
.rp-info{flex:0 1 auto;min-width:0;padding:2px 8px;border-radius:8px;background:rgba(0,0,0,.45);color:#ffe9b0;font:700 12px/1.25 system-ui,sans-serif;text-align:right;white-space:normal;overflow-wrap:anywhere;pointer-events:none}
.rp-bar{flex:0 0 auto;display:flex;align-items:center;gap:6px;padding:6px 8px calc(6px + env(safe-area-inset-bottom,0px));background:linear-gradient(180deg,#1b1430,#0d0a18);border-top:1.5px solid rgba(201,162,39,.5);min-height:50px;box-sizing:border-box;z-index:60;position:relative;touch-action:none}
.rp-bar button{appearance:none;flex:0 0 auto;min-width:44px;height:38px;padding:0 10px;border-radius:10px;border:1.5px solid rgba(255,255,255,.7);background:rgba(90,58,16,.75);color:#fff;font:800 15px/1 system-ui,sans-serif;cursor:pointer;white-space:nowrap}
.rp-bar button:active{filter:brightness(1.2)}
.rp-bar .rp-exit{background:rgba(150,40,40,.75);font-size:13px;max-width:96px;overflow:hidden;text-overflow:clip}
.rp-seek{flex:1 1 auto;min-width:40px;accent-color:#e8c15a;height:28px}
.rp-time{flex:0 0 auto;color:#f3e6c8;font:700 12px/1 ui-monospace,Menlo,monospace;white-space:nowrap}
.rp-done{position:absolute;inset:var(--rp-top,0px) 0 var(--rp-bot,0px) 0;z-index:200;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px;background:rgba(0,0,0,.66)}
.rp-done[hidden],.rp-loading[hidden]{display:none}
.rp-done h3{margin:0;color:#fff;font:900 clamp(20px,6vw,28px)/1.2 system-ui,sans-serif;text-shadow:0 2px 8px #000;text-align:center}
.rp-done button{width:min(80%,280px);min-height:46px;padding:8px 12px;border-radius:12px;border:2px solid rgba(255,255,255,.8);background:#5a3a10;color:#ffe08a;font:800 16px/1.2 system-ui,sans-serif;cursor:pointer;white-space:normal;overflow:hidden}
.rp-done button.rp-d-again{background:#c9a227;color:#2a1a04}
.rp-loading{position:absolute;inset:var(--rp-top,0px) 0 var(--rp-bot,0px) 0;z-index:201;display:flex;align-items:center;justify-content:center;color:#ffe08a;font:800 18px system-ui,sans-serif;background:rgba(12,8,18,.88);text-align:center;padding:16px}
#screen-replay-menu{position:relative;align-items:center;gap:6px;padding:max(8px,env(safe-area-inset-top,0px)) 10px max(6px,env(safe-area-inset-bottom,0px))}
#screen-replay-menu > .sub-back{position:absolute;left:10px;top:max(10px,env(safe-area-inset-top,0px));z-index:20}
#screen-replay-menu .rp-m-title{margin:2px 0 0;font-size:clamp(1.05rem,3dvh,1.5rem);line-height:30px;color:#ffe08a;text-align:center;flex:0 0 auto;padding:0 84px;max-width:100%;box-sizing:border-box;white-space:nowrap;overflow:hidden}
#screen-replay-menu .rp-m-desc{margin:0;max-width:460px;width:100%;font-size:clamp(0.66rem,1.7dvh,0.82rem);line-height:1.35;color:#cbb896;text-align:center;flex:0 0 auto;overflow-wrap:anywhere}
#screen-replay-menu .rp-tabs{display:flex;gap:6px;width:100%;max-width:460px;flex:0 0 auto}
#screen-replay-menu .rp-tab{appearance:none;flex:1 1 0;min-width:0;min-height:38px;padding:6px 4px;border-radius:10px;border:1.5px solid rgba(232,193,90,.55);background:rgba(40,28,12,.7);color:#e8d9b8;font:800 13px/1.2 system-ui,sans-serif;white-space:normal;overflow:hidden;cursor:pointer}
#screen-replay-menu .rp-tab.active{background:linear-gradient(180deg,#5a3a10,#3a2408);color:#ffe08a;border-color:#e8c15a;box-shadow:0 0 10px rgba(232,193,90,.35)}
#screen-replay-menu .rp-msg{margin:0;width:100%;max-width:460px;box-sizing:border-box;padding:6px 10px;border-radius:10px;background:rgba(40,60,30,.9);border:1px solid rgba(160,230,140,.6);color:#fff;font:700 13px/1.4 system-ui,sans-serif;text-align:center;flex:0 0 auto}
#screen-replay-menu .rp-msg.ng{background:rgba(110,25,25,.92);border-color:#ff9a9a}
#screen-replay-menu .rp-msg[hidden]{display:none}
#screen-replay-menu .rp-scroll{flex:1 1 auto;min-height:0;width:100%;max-width:460px;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;padding:2px 0 6px}
#screen-replay-menu .rp-foot{flex:0 0 auto;width:100%;max-width:280px}
#screen-replay-menu .rp-foot .btn{width:100%;min-height:40px}
.rp-list{display:flex;flex-direction:column;gap:8px}
.rp-empty{margin:0;color:#e0d2b4;font:600 14px/1.6 system-ui,sans-serif;text-align:center;padding:24px 8px;opacity:.9}
.rp-item{border-radius:12px;padding:8px 10px;background:linear-gradient(180deg,rgba(42,31,58,.95),rgba(20,14,28,.95));border:1.5px solid rgba(201,162,39,.45);color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.4)}
.rp-item.best{border-color:rgba(255,210,90,.9);background:linear-gradient(180deg,rgba(78,58,18,.95),rgba(36,26,10,.95))}
.rp-it-top{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}
.rp-res{flex:0 0 auto;padding:2px 8px;border-radius:999px;font:900 12px/1.3 system-ui,sans-serif}
.rp-res.win{background:#ffcf4a;color:#3a2600}.rp-res.lose{background:#5d5670;color:#fff}
.rp-mode{font:800 14px/1.3 system-ui,sans-serif;min-width:0;overflow-wrap:anywhere}
.rp-date{margin-left:auto;font:600 12px/1.3 ui-monospace,Menlo,monospace;color:#d8c8a8}
.rp-it-stats{display:flex;flex-wrap:wrap;gap:2px 12px;margin-top:4px;font:700 12px/1.4 system-ui,sans-serif;color:#efe4cc}
.rp-it-btns{display:flex;gap:6px;margin-top:6px}
.rp-it-btns button{appearance:none;flex:1 1 0;min-width:0;min-height:38px;padding:4px 4px;border-radius:9px;border:1.5px solid rgba(255,255,255,.75);background:#3f6b2a;color:#fff;font:800 13px/1.15 system-ui,sans-serif;cursor:pointer;white-space:normal;overflow:hidden}
.rp-it-btns .rp-b-best{background:#a8761c}.rp-it-btns .rp-b-best:disabled{background:#5a5030;opacity:.85;cursor:default}
.rp-it-btns .rp-b-del{background:#7a2a2a;flex:0.8 1 0}.rp-it-btns .rp-b-del.ask{background:#d23a3a}
#result-overlay .rp-end{display:flex;flex-direction:column;align-items:center;gap:6px;width:min(100%,320px);box-sizing:border-box;margin:4px auto 0;padding:8px 10px;border-radius:12px;background:rgba(30,22,40,.88);border:1.5px solid rgba(232,193,90,.6);pointer-events:auto;flex-shrink:0}
.rp-end-q{color:#fff;font:800 14px/1.3 system-ui,sans-serif;text-align:center}
.rp-end-btns{display:flex;gap:6px;width:100%}
.rp-end-btns button{appearance:none;flex:1 1 0;min-width:0;min-height:40px;padding:4px 6px;border-radius:10px;border:1.5px solid rgba(255,255,255,.8);background:#3f6b2a;color:#fff;font:800 13px/1.15 system-ui,sans-serif;cursor:pointer;white-space:normal;overflow:hidden}
.rp-end-btns .rp-end-best{background:#a8761c}
.rp-end-btns button:disabled{opacity:.55;cursor:default}
.rp-end-msg{color:#ffe9a8;font:700 12px/1.35 system-ui,sans-serif;text-align:center}
.rp-end-msg.ng{color:#ffb3b3}.rp-end-msg[hidden],.rp-end [hidden]{display:none}
@media (max-height:620px){#result-overlay .rp-end{padding:5px 8px;gap:4px}.rp-end-btns button{min-height:36px}.rp-end-q{font-size:13px}}
`;
let _cssDone = false;
function injectCss() { if (_cssDone) return; _cssDone = true; const s = document.createElement('style'); s.id = 'rp-style'; s.textContent = CSS; document.head.appendChild(s); }

let H = null; // hooks from game.js

/* 訪問ログ (nikkukyuu-visitlog): リプレイ機能が使われた印だけを送る（ev=ui, t=replay_menu / replay_play / replay_best）。
 * 対戦カウンター・ランキング・PT・セーブデータには触れない。失敗しても何もしない。i は英数字と _ @ . - のみ（Worker 側の形式）。 */
function visitLog(t, i) {
  try {
    const item = String(i == null ? '' : i).replace(/[^A-Za-z0-9_@.-]/g, '').slice(0, 40);
    if (typeof window !== 'undefined' && window.__nkVisitUi) window.__nkVisitUi(t, item, 0);
  } catch (_) { /* ignore */ }
}
function modeTag(m) { return m ? String(m.mode || '').replace(/[^A-Za-z0-9_-]/g, '') : ''; }

/* ---------------- player (inside #screen-match) ---------------- */
const P = { built: false, rec: null, meta: null, idx: -1, vt: 0, playing: false, speed: 1, raf: 0, lastTs: 0, from: 'menu', seeking: false, R: {}, applied: {}, saved: null };

function buildPlayer() {
  if (P.built) return;
  const head = el('div', 'rp-head');
  const badge = el('div', 'rp-badge'); badge.setAttribute('data-nk-noi18n', ''); badge.append(el('i'), document.createTextNode('REPLAY'));
  const info = el('div', 'rp-info');
  head.append(badge, info);
  const done = el('div', 'rp-done'); done.hidden = true;
  const dH = el('h3', '', tr('ended'));
  const bAgain = btn('rp-d-again', tr('again'), () => { done.hidden = true; P.vt = 0; seek(0); play(true); });
  const bList = btn('rp-d-list', tr('list'), () => closePlayer('menu'));
  const bMenu = btn('rp-d-menu', tr('menu'), () => closePlayer('title'));
  [bAgain, bList, bMenu].forEach((b) => b.setAttribute('data-rp-fit', ''));
  done.append(dH, bAgain, bList, bMenu);
  const loading = el('div', 'rp-loading', tr('loading')); loading.hidden = true;
  const bar = el('div', 'rp-bar allow-scroll');
  const bPlay = btn('rp-play', '⏸', () => play(!P.playing));
  bPlay.setAttribute('data-nk-noi18n', '');
  const bSpeed = btn('rp-speed', '1x', () => { P.speed = P.speed === 1 ? 2 : 1; bSpeed.textContent = P.speed + 'x'; });
  bSpeed.setAttribute('aria-label', tr('aSpeed'));
  const seekEl = el('input', 'rp-seek'); seekEl.type = 'range'; seekEl.min = '0'; seekEl.max = '1000'; seekEl.step = '1'; seekEl.value = '0';
  seekEl.setAttribute('aria-label', tr('aSeek'));
  seekEl.addEventListener('input', () => { if (!P.rec) return; const t = Number(seekEl.value) / 1000 * lastT(); P.vt = t; seekTime(t); done.hidden = true; drawNow(); });
  const endDrag = () => { P.seeking = false; };
  seekEl.addEventListener('pointerdown', () => { P.seeking = true; });
  seekEl.addEventListener('pointerup', endDrag); seekEl.addEventListener('pointercancel', endDrag); seekEl.addEventListener('change', endDrag);
  const time = el('span', 'rp-time', '0:00 / 0:00');
  const bExit = btn('rp-exit', tr('exit'), () => closePlayer(P.from === 'end' ? 'title' : 'menu'));
  bExit.setAttribute('aria-label', tr('exit'));
  bar.append(bPlay, bSpeed, seekEl, time, bExit);
  Object.assign(P, { built: true, head, info, done, dH, bAgain, bList, bMenu, loading, bar, bPlay, bSpeed, seekEl, time, bExit });
  window.addEventListener('resize', () => { if (isOpen()) { relayout(); clearTimeout(P._fitT); P._fitT = setTimeout(() => { fitAll(P.done); fitText(P.bExit); }, 120); } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && P.playing) play(false); });
}
const isOpen = () => { const m = matchEl(); return !!(m && m.classList.contains('rp-mode') && m.classList.contains('active')); };
function mount() {
  const m = matchEl();
  P.saved = domCapture();       // restored when the replay closes
  P.applied = {};
  m.classList.add('rp-mode');
  m.insertBefore(P.head, m.firstChild);
  m.append(P.bar, P.done, P.loading);
  setInsets();
}
function unmount() {
  const m = matchEl(); if (!m) return;
  if (P.saved) { for (const k of DOM_KEYS) domApply(k, P.saved[k]); P.saved = null; }
  [P.head, P.bar, P.done, P.loading].forEach((n) => n && n.remove());
  m.classList.remove('rp-mode', 'rp-paused');
  m.style.removeProperty('--rp-top'); m.style.removeProperty('--rp-bot');
}
function setInsets() { const m = matchEl(); if (!m || !P.head) return; m.style.setProperty('--rp-top', P.head.offsetHeight + 'px'); m.style.setProperty('--rp-bot', P.bar.offsetHeight + 'px'); }
function relayout() { setInsets(); try { if (H && H.layout) H.layout(); } catch (_) {} drawNow(); }
const lastT = () => (P.rec ? P.rec.times[P.rec.times.length - 1] : 0);
function applyIdx(i) {
  const l = P.rec.lines[i], tab = l.indexOf('\t');
  const F = JSON.parse(l.slice(tab + 1));
  if (P.rec.keys[i] === 1) P.R = {};
  for (const k in F) P.R[k] = F[k];
  P.idx = i;
}
function seek(i) { i = Math.max(0, Math.min(P.rec.lines.length - 1, i)); let k = i; while (k > 0 && !P.rec.keys[k]) k--; for (let j = k; j <= i; j++) applyIdx(j); }
function idxAt(t) { const a = P.rec.times; let lo = 0, hi = a.length - 1; if (t <= a[0]) return 0; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= t) lo = m; else hi = m - 1; } return lo; }
function seekTime(t) { const i = idxAt(t); if (i < P.idx || P.idx < 0 || i - P.idx > 300) seek(i); else for (let j = P.idx + 1; j <= i; j++) applyIdx(j); }
function syncDom() { for (const k of DOM_KEYS) { const v = P.R[k]; if (v != null && P.applied[k] !== v) { P.applied[k] = v; domApply(k, v); } } }
/** draw the decoded frame; the clock (performance.now) runs on from the recorded value of that frame */
function drawState() {
  const R = P.R;
  if (!R || R.n == null || !H) return;
  const tI = P.rec.times[P.idx] || 0;
  const vnow = R.n + Math.max(0, Math.min(P.vt - tI, 200));
  const own = Object.prototype.hasOwnProperty.call(performance, 'now');
  const prev = performance.now;
  try { performance.now = () => vnow; } catch (_) {}
  try { H.draw(R, P.rec.header, vnow); }
  catch (e) { console.warn('replay draw error', e); }
  finally { try { if (own) performance.now = prev; else delete performance.now; } catch (_) {} }
}
function drawNow() {
  if (!P.rec) return;
  drawState();
  syncDom();
  const total = lastT();
  P.time.textContent = fmtDur(Math.min(P.vt, total) / 1000) + ' / ' + fmtDur(total / 1000);
  if (!P.seeking) P.seekEl.value = String(total ? Math.round(Math.min(1, P.vt / total) * 1000) : 0);
}
function loop(ts) {
  P.raf = 0;
  if (!P.rec || !isOpen()) return;
  const dt = Math.min(100, Math.max(0, ts - (P.lastTs || ts)));
  P.lastTs = ts;
  if (P.playing) {
    P.vt += dt * P.speed;
    const end = lastT();
    if (P.vt >= end) { P.vt = end; seekTime(end); drawNow(); finishPlay(); P.raf = requestAnimationFrame(loop); return; }
    seekTime(P.vt);
  }
  drawNow();
  P.raf = requestAnimationFrame(loop);
}
function play(on) {
  if (!P.rec) return;
  if (on && P.vt >= lastT()) { P.vt = 0; seek(0); }
  P.playing = !!on;
  P.done.hidden = true;
  P.bPlay.textContent = P.playing ? '⏸' : '▶';
  P.bPlay.setAttribute('aria-label', tr(P.playing ? 'aPause' : 'aPlay'));
  const m = matchEl(); if (m) m.classList.toggle('rp-paused', !P.playing);
  P.lastTs = 0;
  if (!P.raf) P.raf = requestAnimationFrame(loop);
}
function finishPlay() {
  P.playing = false;
  P.bPlay.textContent = '▶';
  P.bPlay.setAttribute('aria-label', tr('aPlay'));
  // hold the last frame a moment, then offer again / list / menu
  setTimeout(() => { if (P.rec && !P.playing && P.vt >= lastT()) { P.done.hidden = false; fitSoon(P.done); } }, 700);
}
function stopPlayer() {
  P.playing = false;
  if (P.raf) cancelAnimationFrame(P.raf);
  P.raf = 0; P.rec = null; P.meta = null; P.idx = -1; P.vt = 0; P.R = {}; P.applied = {};
}
function closePlayer(to) {
  stopPlayer();
  unmount();
  try { if (H && H.layout) H.layout(); } catch (_) {}
  if (to === 'title') { if (H && H.goTitle) H.goTitle(); }
  else openMenu(undefined, true);
}
export async function openReplay(id, from = 'menu') {
  if (!H) return;
  injectCss();
  buildPlayer();
  stopPlayer();
  if (matchEl() && matchEl().classList.contains('rp-mode')) unmount();
  P.from = from;
  P.done.hidden = true;
  P.loading.textContent = tr('loading');
  P.loading.hidden = false;
  P.info.replaceChildren();
  P.bSpeed.textContent = '1x'; P.speed = 1;
  H.show();           // #screen-match
  mount();
  try { if (H.layout) H.layout(); } catch (_) {}
  try {
    const [meta, data] = await Promise.all([Store.getMeta(id), Store.getData(id)]);
    if (!meta || data == null) throw new Error('missing');
    const rec = await loadRec(meta, data);
    if (!isOpen()) return;
    P.meta = meta; P.rec = rec;
    P.info.replaceChildren(el('span', '', modeLabel(meta)), document.createTextNode(' · '), el('span', '', tr(meta.won ? 'win' : 'lose')));
    seek(0);
    P.loading.hidden = true;
    drawNow();
    play(true);
    fitText(P.bExit);
    visitLog('replay_play', [from === 'end' ? 'end' : 'menu', meta.kind === 'best' ? 'best' : 'hist', modeTag(meta)].join('@'));
  } catch (e) {
    console.warn('replay load failed', e);
    P.loading.textContent = tr('loadNg');
    setTimeout(() => { if (isOpen() && !P.rec) closePlayer(from === 'end' ? 'title' : 'menu'); }, 1800);
  }
}

/* ---------------- replay menu ---------------- */
const M = { el: null, tab: 'hist', msgT: 0 };
function buildMenu() {
  if (M.el) return M.el;
  const s = el('section', 'screen'); s.id = 'screen-replay-menu';
  const back = btn('sub-back rp-m-back', tr('back'), () => H && H.goTitle());
  back.setAttribute('aria-label', tr('toTitle'));
  const h2 = el('h2', 'rp-m-title', tr('titleH'));
  const desc = el('p', 'rp-m-desc', tr('desc'));
  const tabs = el('div', 'rp-tabs'); tabs.setAttribute('role', 'tablist');
  for (const k of ['hist', 'best']) {
    const b = btn('rp-tab' + (k === 'hist' ? ' active' : ''), tr(k === 'hist' ? 'tabH' : 'tabB'), () => { M.tab = k; renderMenu(); });
    b.dataset.rpTab = k; b.setAttribute('role', 'tab'); b.setAttribute('data-rp-fit', '');
    tabs.append(b);
  }
  const msg = el('p', 'rp-msg'); msg.setAttribute('role', 'status'); msg.setAttribute('aria-live', 'polite'); msg.hidden = true;
  const sc = el('div', 'rp-scroll allow-scroll'); sc.append(el('div', 'rp-list'));
  const foot = el('div', 'rp-foot'); foot.append(btn('btn btn-ghost rp-m-menu', tr('toTitle'), () => H && H.goTitle()));
  s.append(back, h2, desc, tabs, msg, sc, foot);
  document.getElementById('app').appendChild(s);
  M.el = s;
  window.addEventListener('resize', () => { if (s.classList.contains('active')) { clearTimeout(M._fitT); M._fitT = setTimeout(() => fitAll(s), 120); } });
  return s;
}
function menuMsg(text, ng = false) {
  const m = M.el.querySelector('.rp-msg');
  clearTimeout(M.msgT);
  if (!text) { m.hidden = true; return; }
  m.textContent = text; m.hidden = false; m.classList.toggle('ng', !!ng);
  M.msgT = setTimeout(() => { m.hidden = true; }, ng ? 6000 : 3000);
}
function itemCard(m, bestSrc) {
  const best = m.kind === 'best';
  const c = el('div', 'rp-item' + (best ? ' best' : ''));
  const top = el('div', 'rp-it-top');
  top.append(el('span', 'rp-res ' + (m.won ? 'win' : 'lose'), tr(m.won ? 'win' : 'lose')), el('span', 'rp-mode', modeLabel(m)), el('span', 'rp-date', fmtDate(m.at || 0)));
  const st = el('div', 'rp-it-stats');
  st.append(el('span', '', '⏱ ' + fmtDur((m.durMs || 0) / 1000)));
  if (Number.isFinite(m.hp)) { const s = el('span', ''); s.append(document.createTextNode('❤ '), el('span', '', tr('life')), document.createTextNode(' ' + Math.max(0, Math.round(m.hp * 2) / 2) + '/' + (m.maxHp || 10))); st.append(s); }
  if (m.mode !== 'pvp' && Number.isFinite(m.pt) && m.pt > 0) st.append(el('span', '', '💰 +' + Math.round(m.pt) + ' pt'));
  const bs = el('div', 'rp-it-btns');
  const bp = btn('rp-b-play', tr('play'), () => openReplay(m.id, 'menu'));
  bp.setAttribute('data-rp-fit', '');
  bs.append(bp);
  if (!best) {
    const saved = bestSrc.has(m.id);
    const b = btn('rp-b-best', tr(saved ? 'inBest' : 'toBest'), async () => {
      b.disabled = true;
      try { const r = await Store.saveBest(m.id); if (!(r && r.dup)) visitLog('replay_best', ['menu', modeTag(m)].join('@')); menuMsg(tr('savedOk')); await renderMenu(); }
      catch (e) { b.disabled = false; menuMsg(tr(e && e.code === 'full' ? 'full' : 'saveNg'), true); }
    });
    b.disabled = saved;
    b.setAttribute('data-rp-fit', '');
    bs.append(b);
  }
  const d = btn('rp-b-del', tr('del'), async () => {
    if (!d.classList.contains('ask')) { d.classList.add('ask'); d.textContent = tr('delQ'); fitSoon(bs); setTimeout(() => { if (d.isConnected && !d.disabled) { d.classList.remove('ask'); d.textContent = tr('del'); fitSoon(bs); } }, 3000); return; }
    d.disabled = true;
    try { await Store.remove(m.id); menuMsg(tr('deleted')); } catch (_) { menuMsg(tr('saveNg'), true); }
    await renderMenu();
  });
  d.setAttribute('data-rp-fit', '');
  bs.append(d);
  c.dataset.id = m.id;
  c.append(top, st, bs);
  return c;
}
async function renderMenu() {
  const s = M.el; if (!s) return;
  s.querySelectorAll('[data-rp-tab]').forEach((b) => { const on = b.dataset.rpTab === M.tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
  const list = s.querySelector('.rp-list');
  let all;
  try { all = await Store.list(); }
  catch (_) { list.replaceChildren(el('p', 'rp-empty', tr('noDb'))); fitSoon(s); return; }
  const bestSrc = new Set(all.filter((m) => m.kind === 'best' && m.src).map((m) => m.src));
  const items = all.filter((m) => m.kind === M.tab);
  list.replaceChildren(...(items.length ? items.map((m) => itemCard(m, bestSrc)) : [el('p', 'rp-empty', tr(M.tab === 'hist' ? 'emptyH' : 'emptyB'))]));
  fitSoon(s);
}
export function openMenu(tab, fromPlayer = false) {
  if (!H) return;
  injectCss();
  buildMenu();
  if (tab) M.tab = tab;
  menuMsg('');
  H.showMenu();
  if (!fromPlayer) visitLog('replay_menu', M.tab === 'best' ? 'best' : 'hist'); // 再生画面から一覧へ戻ったときは数えない
  renderMenu();
}

/* ---------------- post-match prompt (result overlay) ---------------- */
/** Adds 「リプレイを見ますか？ ▶見る / ★ベストに保存」 above the result buttons. savedP resolves to the history id. */
export function attachEndPrompt(ov, savedP) {
  if (!ov) return;
  injectCss();
  ov.querySelectorAll('.rp-end').forEach((n) => n.remove());
  const box = el('div', 'rp-end');
  const q = el('div', 'rp-end-q', tr('q'));
  const row = el('div', 'rp-end-btns');
  const msg = el('div', 'rp-end-msg', tr('saving'));
  let id = null;
  const bW = btn('rp-end-watch', tr('watch'), () => { if (!id || !H) return; H.leaveGame(); openReplay(id, 'end'); });
  const bB = btn('rp-end-best', tr('saveBest'), async () => {
    if (!id) return;
    bB.disabled = true;
    try {
      const r = await Store.saveBest(id);
      if (!(r && r.dup)) { let bm = null; try { bm = await Store.getMeta(id); } catch (_) {} visitLog('replay_best', ['end', modeTag(bm)].join('@')); }
      msg.textContent = tr('savedOk'); msg.classList.remove('ng'); msg.hidden = false; bB.textContent = tr('inBest');
    } catch (e) { bB.disabled = false; msg.textContent = tr(e && e.code === 'full' ? 'full' : 'saveNg'); msg.classList.add('ng'); msg.hidden = false; }
    fitSoon(box);
  });
  bW.disabled = true; bB.disabled = true;
  bW.setAttribute('data-rp-fit', ''); bB.setAttribute('data-rp-fit', '');
  row.append(bW, bB);
  box.append(q, row, msg);
  const col = ov.querySelector('#btn-again');
  const anchor = col && col.closest('.btn-col');
  if (anchor && anchor.parentNode === ov) ov.insertBefore(box, anchor); else ov.appendChild(box);
  fitSoon(box);
  Promise.resolve(savedP).then((sid) => {
    if (!box.isConnected) return;
    id = sid;
    bW.disabled = false; bB.disabled = false;
    msg.hidden = true;
    fitSoon(box);
  }).catch(() => {
    if (!box.isConnected) return;
    q.hidden = true; row.hidden = true;
    msg.textContent = tr('saveNg'); msg.classList.add('ng'); msg.hidden = false;
  });
}

/* ---------------- init (game.js) ---------------- */
/** hooks: { show(), showMenu(), goTitle(), leaveGame(), layout(), draw(state, header) } */
export function initReplay(hooks) {
  H = hooks;
  injectCss();
  buildPlayer();
  buildMenu();
  return { openMenu, openReplay };
}
export const isReplayOpen = isOpen;

// test / debug handle (read-only)
window.__hhReplay = {
  Store, J, ReplayRecorder, loadRec, openReplay, openMenu, domCapture, menuMsg: (t, ng) => menuMsg(t, ng),
  /** draw frame i (paused) and return both board canvases as PNG data URLs */
  renderAt: (i) => { if (!P.rec) return null; P.playing = false; P.done.hidden = true; seek(i); P.vt = P.rec.times[i]; drawNow(); const t = document.getElementById('canvas-top'), b = document.getElementById('canvas-bot'); return { top: t.toDataURL('image/png'), bot: b.toDataURL('image/png'), tw: t.width, th: t.height, bw: b.width, bh: b.height }; },
  state: () => ({ idx: P.idx, vt: P.vt, playing: P.playing, speed: P.speed, n: P.rec ? P.rec.lines.length : 0, total: lastT(), done: !P.done.hidden, open: isOpen(), meta: P.meta }),
};
