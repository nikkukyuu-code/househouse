/**
 * トリックハウスバトル — Core game loop (mobile-first)
 */

import {
  TILE, FLOORS, COLS, ROWS, T, MAX_TRAPS, MAX_HP, BOMB_DAMAGE, PIT_DAMAGE,
  TRAP_BOMB, TRAP_PIT, normalizeTrap,
  createBlueprint, createEmptyHouseData, isWalkable, isPlaceable,
  validateHouse, getSpawn, tileAt, drawHouse, drawPlayer, drawTrapSprite, drawChestSprite,
  floorLabel, COLORS, generateComHouse, parseHouse,
  HOUSE_SKINS, getHouseSkin, preloadTextures,
} from './house.js?v=20261213013404';
import { NetSession, QuickMatch, loadPeerJS, isPeerAvailable, isValidRoomCode, normalizeRoomCode } from './net.js?v=20261213013404';
import { $, showScreen, setStatus, heartsHtml, bindHold, bindTap, lockTouch, flashOverlay, attachScrollHint } from './ui.js?v=20261213013404';
import { unlockAudio, loadMutePref, setMuted, isMuted, play as sfx } from './sound.js?v=20261213013404';
import { hitBattleCounter, hitBattleCountOnly, visitBattleStart, loadBattleCount } from './stats.js?v=20261213013404';
import { ReplayRecorder, initReplay, attachEndPrompt, isReplayOpen, openMenu as openReplayMenu } from './replay.js?v=20261213013404';
import {
  beginComRankMatch, submitComResult, applyComResult, loadStreak, refreshStreakUi, setRankContext,
  paintResultRank, showAlmostMatchBanner, openRanking, bindRankingUi, installDebugHook,
  retryPending, formatRankTime,
} from './ranking.js?v=20261213013404';

export const GAME_VERSION = '2026-12-13 01:34:04';
export const GAME_VERSION_BUST = '20261213013404';
export const GAME_BUILD_TIME = 1797093244893;

const blueprint = createBlueprint();

/** App state */
const S = {
  mode: null, // 'online-host' | 'online-guest' | 'local' | 'com'
  comDiff: 'normal', // COM difficulty: 'normal' (普通レベル) | 'strong' (ランカーレベル, the only one counted for the ranking)
  net: null,
  phase: 'title',
  myHouse: createEmptyHouseData(),
  theirHouse: createEmptyHouseData(),
  setupTool: 'chest', // 'chest' | 'trap-bomb' | 'trap-pit' | 'erase'
  setupFloor: 0,
  setupWhich: 'mine',
  localStep: 0,
  me: null,
  foe: null,
  myHp: MAX_HP,
  foeHp: MAX_HP,
  myTriggered: new Set(),
  foeTriggered: new Set(),
  ended: false,
  winner: null,
  holdDir: null,
  ingameTipOpen: false,
  moveCooldown: 0,
  fx: [],
  time: 0,
  readyMine: false,
  readyTheirs: false,
  peerReady: false,
  iAmReady: false,
  /** After win/lose, reveal opponent chest on bottom view */
  revealSecrets: false,
  /** Spotlight enlarge: char + chest/trap at hit moment */
  heroFocus: null,
  /** Chest-room alarm: soft red pulse on top/bot when explorer in that chest's room */
  chestAlarm: { top: false, bot: false },
};

let canvTop, canvBot, ctxTop, ctxBot;
let animId = 0;
let lastTs = 0;

/** Always use CSS pixel size from layout — never canvas.width (DPR backing store). */
function cssSize(canvas) {
  const rect = canvas.getBoundingClientRect();
  const w = rect.width || canvas.clientWidth || 1;
  const h = rect.height || canvas.clientHeight || 1;
  return { w: Math.max(1, w), h: Math.max(1, h) };
}

function cellSizeFor(canvas) {
  const { w, h } = cssSize(canvas);
  return Math.max(1, Math.floor(Math.min(w / COLS, h / ROWS)));
}

function isTrapTool(tool) {
  return tool === 'trap' || tool === 'trap-bomb' || tool === 'trap-normal' || tool === 'trap-pit';
}

function layoutCanvas(c) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = c.getBoundingClientRect();
  const cssW = Math.max(1, rect.width);
  const cssH = Math.max(1, rect.height);
  c.width = Math.floor(cssW * dpr);
  c.height = Math.floor(cssH * dpr);
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function resizeCanvases() {
  if (canvTop) ctxTop = layoutCanvas(canvTop);
  if (canvBot) ctxBot = layoutCanvas(canvBot);
  const setup = $('setup-canvas');
  if (setup && setup.classList.contains('active-canvas')) {
    layoutCanvas(setup);
  }
}

function makeExplorer(houseData, label) {
  const sp = getSpawn();
  return {
    label,
    floor: sp.floor,
    x: sp.x,
    y: sp.y,
    house: houseData,
    hp: MAX_HP,
    triggered: new Set(),
    foundChest: false,
    dead: false,
  };
}

function tryMove(ex, dx, dy) {
  const nx = ex.x + dx;
  const ny = ex.y + dy;
  const t = tileAt(blueprint, ex.floor, nx, ny);
  if (!isWalkable(t)) return false;
  ex.x = nx;
  ex.y = ny;
  if (t === T.STAIRS_UP && ex.floor < FLOORS - 1) {
    if (ex === S.me) sfx('stairs');
    ex.floor += 1;
    const down = findStairs(ex.floor, T.STAIRS_DOWN);
    if (down) { ex.x = down.x; ex.y = down.y; }
  } else if (t === T.STAIRS_DOWN && ex.floor > 0) {
    if (ex === S.me) sfx('stairs');
    ex.floor -= 1;
    const up = findStairs(ex.floor, T.STAIRS_UP);
    if (up) { ex.x = up.x; ex.y = up.y; }
  }
  return true;
}

function findStairs(floor, kind) {
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (blueprint[floor][y][x] === kind) return { x, y };
    }
  }
  return null;
}

/** Room interior tiles — doors are boundaries between rooms */
function isRoomTile(t) {
  return t === T.FLOOR || t === T.STAIRS_UP || t === T.STAIRS_DOWN;
}

/**
 * Two cells are the same room if connected via FLOOR/stairs without crossing walls or doors.
 */
function sameRoom(floor, x1, y1, x2, y2) {
  if (floor == null) return false;
  if (!isRoomTile(tileAt(blueprint, floor, x1, y1))) return false;
  if (!isRoomTile(tileAt(blueprint, floor, x2, y2))) return false;
  if (x1 === x2 && y1 === y2) return true;
  const key = (x, y) => `${x},${y}`;
  const visited = new Set([key(x1, y1)]);
  const q = [{ x: x1, y: y1 }];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (q.length) {
    const c = q.shift();
    if (c.x === x2 && c.y === y2) return true;
    for (const [dx, dy] of dirs) {
      const nx = c.x + dx;
      const ny = c.y + dy;
      const k = key(nx, ny);
      if (visited.has(k)) continue;
      if (!isRoomTile(tileAt(blueprint, floor, nx, ny))) continue;
      visited.add(k);
      q.push({ x: nx, y: ny });
    }
  }
  return false;
}

/** All walkable room cells connected to (sx,sy) on the same floor (doors block). */
function roomCells(floor, sx, sy) {
  const cells = [];
  if (!isRoomTile(tileAt(blueprint, floor, sx, sy))) return cells;
  const visited = new Set([`${sx},${sy}`]);
  const q = [{ x: sx, y: sy }];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (q.length) {
    const c = q.shift();
    cells.push(c);
    for (const [dx, dy] of dirs) {
      const nx = c.x + dx;
      const ny = c.y + dy;
      const k = `${nx},${ny}`;
      if (visited.has(k)) continue;
      if (!isRoomTile(tileAt(blueprint, floor, nx, ny))) continue;
      visited.add(k);
      q.push({ x: nx, y: ny });
    }
  }
  return cells;
}

/** Alarm only when opponent enters YOUR chest room (top view). No player-side alarm. */
function updateChestAlarms() {
  const prev = S.chestAlarm || { top: false, bot: false };
  let top = false;
  if (!S.ended && S.foe && S.myHouse && S.myHouse.chest) {
    const c = S.myHouse.chest;
    if (S.foe.floor === c.floor && sameRoom(c.floor, c.x, c.y, S.foe.x, S.foe.y)) {
      top = true;
    }
  }
  if (top && !prev.top) {
    try { sfx('alarm'); } catch (_) {}
    enqueueTip('match-alarm');
  }
  S.chestAlarm = { top, bot: false };
}

const FALL_LAND_MS = 450;

/** Simple pitfall presentation: hole + character drops straight down, short banner. */
function playFallFx(view, fromFloor, willDrop, delayMs = 900) {
  const canvas = $(view === 'bot' ? 'canvas-bot' : 'canvas-top');
  const wrap = canvas && canvas.parentElement;
  if (!wrap) return;
  const old = wrap.querySelector('.fall-fx');
  if (old) old.remove();
  clearTimeout(wrap._fallT1); clearTimeout(wrap._fallT2);
  const drop = willDrop && fromFloor > 0;
  const chained = wrap._chain && Date.now() < (wrap._chainUntil || 0)
    && wrap._chain[wrap._chain.length - 1] === fromFloor;
  const chain = chained ? wrap._chain.slice() : [fromFloor];
  if (drop) chain.push(fromFloor - 1);
  wrap._chain = chain;
  wrap._chainUntil = Date.now() + delayMs + FALL_LAND_MS + 400;
  let label;
  if (chain.length > 1) {
    const last = chain.length - 1;
    const parts = chain.map((f, i) => {
      const cls = i === last ? 'fb-to' + (chained || chain.length === 2 ? ' fb-new' : '') : 'fb-from';
      return `<span class="${cls}">${floorLabel(f)}</span>`;
    }).join('<span class="fb-arr">↓</span>');
    label = `<span class="fb-title">${chained ? '連続落下！' : '落とし穴！'}</span><span class="fb-floors">${parts}</span>${drop ? '' : '<span class="fb-title"> -1</span>'}`;
  } else {
    label = '<span class="fb-title">落とし穴！ -1</span>';
  }
  const color = view === 'bot' ? COLORS.player1 : COLORS.player2;
  const el = document.createElement('div');
  el.className = 'fall-fx' + (view === 'top' ? ' small' : '') + (drop ? '' : ' nodrop') + (chained ? ' chained' : '');
  const shade = (hex, amt) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    const c = (v) => Math.max(0, Math.min(255, v + amt));
    return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
  };
  // Full body in a panicked "banzai" pose, same look as the board piece (cap, skin head, body, legs)
  const body = '<svg viewBox="0 0 40 68" aria-hidden="true">'
    // arms raised
    + `<path d="M11 33 L4 13 M29 33 L36 13" stroke="${color}" stroke-width="5" stroke-linecap="round"/>`
    + '<circle cx="4" cy="12" r="3" fill="#f5d0b0"/><circle cx="36" cy="12" r="3" fill="#f5d0b0"/>'
    // legs dangling
    + `<rect x="12" y="50" width="6" height="15" rx="3" fill="${shade(color, -40)}"/><rect x="22" y="50" width="6" height="15" rx="3" fill="${shade(color, -40)}"/>`
    // body
    + `<rect x="9" y="31" width="22" height="21" rx="6" fill="${color}"/><rect x="12" y="33" width="14" height="5" rx="2.5" fill="rgba(255,255,255,.28)"/>`
    // head + cap
    + '<circle cx="20" cy="20" r="11" fill="#f5d0b0" stroke="#c89070" stroke-width="1"/>'
    + `<path d="M9.5 17 A10.5 10.5 0 0 1 30.5 17 Z" fill="${shade(color, -25)}"/>`
    // surprised face
    + '<path d="M12 15.5 Q15 13 17.5 15 M22.5 15 Q25 13 28 15.5" stroke="#222" stroke-width="1.4" fill="none" stroke-linecap="round"/>'
    + '<circle cx="15" cy="20" r="3" fill="#fff" stroke="#222" stroke-width="1"/><circle cx="25" cy="20" r="3" fill="#fff" stroke="#222" stroke-width="1"/>'
    + '<circle cx="15" cy="20" r="1.3" fill="#111"/><circle cx="25" cy="20" r="1.3" fill="#111"/>'
    + '<ellipse cx="20" cy="27" rx="2.2" ry="2.8" fill="#3a0d0d"/>'
    + '<path d="M32 8 Q34.5 12 32 13.5 Q29.5 12 32 8Z" fill="#7fd3ff" stroke="#2a6f9a" stroke-width=".6"/></svg>';
  el.innerHTML = `<div class="fall-bang">!</div><div class="fall-hole"><div class="fall-clip"><div class="fall-body">${body}</div></div></div>`
    + `<div class="fall-banner">${label}</div>`;
  wrap.appendChild(el);
  if (drop) sfx('fall'); else if (chained) sfx('thud');
  if (!S._fallHide) S._fallHide = {};
  if (drop) S._fallHide[view] = performance.now() + delayMs + FALL_LAND_MS;
  if (drop) wrap._fallT1 = setTimeout(() => {
    el.classList.add('landed');
    // Same figure drops in from the top of the board onto the landing tile (board centre = focus cell)
    el.insertAdjacentHTML('beforeend', `<div class="fall-land"><div class="fall-land-body">${body}</div></div>`);
    setTimeout(() => sfx('thud'), FALL_LAND_MS * 0.6);
    const badge = wrap.querySelector(':scope > .floor-badge');
    if (badge) { badge.classList.remove('fallpulse'); void badge.offsetWidth; badge.classList.add('fallpulse'); }
  }, delayMs);
  wrap._fallT2 = setTimeout(() => el.remove(), delayMs + (drop ? FALL_LAND_MS + 30 : 600));
}
if (typeof window !== 'undefined' && /[?&]debug=1\b/.test(location.search)) { window.__debugFallFx = playFallFx; window.__hhState = S; window.__hh = { S, T, endGame, startMatch, generateComHouse, dropFromTrap, aiBoostDangerAround, aiFloorUnvisited, FLOORS, tryMove, checkHazards, onTrapHit, isWalkable, tileAt, blueprint: () => blueprint, aiStep, searchClockMs }; installDebugHook(); }

/** Big floor badge + 3-step gauge on each board (match + setup). */
function updateFloorBadges() {
  if (isReplayOpen()) return; // リプレイ再生中は記録したバッジを表示
  const items = [
    ['canvas-bot', S.me ? S.me.floor : null],
    ['canvas-top', S.foe ? S.foe.floor : null],
    ['setup-canvas', S.setupFloor],
  ];
  for (const [id, f] of items) {
    const c = $(id);
    const wrap = c && c.parentElement;
    if (!wrap) continue;
    let b = wrap.querySelector(':scope > .floor-badge');
    if (!b) {
      b = document.createElement('div');
      b.className = 'floor-badge' + (id === 'canvas-top' ? ' small' : '');
      b.innerHTML = '<b></b><span class="fg"><i>3F</i><i>2F</i><i>1F</i></span>';
      if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
      wrap.appendChild(b);
    }
    if (f == null || f < 0) { b.hidden = true; continue; }
    b.hidden = false;
    if (b._f !== f) {
      if (b._f != null) { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
      b._f = f;
      b.querySelector('b').textContent = floorLabel(f);
      b.querySelectorAll('i').forEach((el, i) => el.classList.toggle('on', 2 - i === f));
    }
  }
}
if (typeof window !== 'undefined') setInterval(() => { try { updateFloorBadges(); } catch (_) {} }, 120);

/**
 * Pitfall drop: if not on 1F, go to floor below.
 * Prefer same x,y if walkable; else near stairs-down of the floor fallen from
 * (arrive at stairs-up on the lower floor); else any walkable.
 */
/** Drop from the pit's own cell; true only if landed directly below at the same x,y. */
function dropFromTrap(ex, tr) {
  ex.floor = tr.floor; ex.x = tr.x; ex.y = tr.y;
  if (!applyPitfallDrop(ex)) return false;
  return ex.floor === tr.floor - 1 && ex.x === tr.x && ex.y === tr.y;
}

function applyPitfallDrop(ex) {
  if (ex.floor <= 0) return false;
  const fromFloor = ex.floor;
  const sx = ex.x;
  const sy = ex.y;
  ex.floor -= 1;

  if (isWalkable(tileAt(blueprint, ex.floor, sx, sy))) {
    ex.x = sx;
    ex.y = sy;
    return true;
  }

  // Stairs-down on the floor we fell from → land at stairs-up on new floor
  const downOnFrom = findStairs(fromFloor, T.STAIRS_DOWN);
  if (downOnFrom) {
    const neighbors = [
      { x: downOnFrom.x, y: downOnFrom.y },
      { x: downOnFrom.x + 1, y: downOnFrom.y },
      { x: downOnFrom.x - 1, y: downOnFrom.y },
      { x: downOnFrom.x, y: downOnFrom.y + 1 },
      { x: downOnFrom.x, y: downOnFrom.y - 1 },
    ];
    for (const n of neighbors) {
      if (isWalkable(tileAt(blueprint, ex.floor, n.x, n.y))) {
        ex.x = n.x;
        ex.y = n.y;
        return true;
      }
    }
  }

  const up = findStairs(ex.floor, T.STAIRS_UP);
  if (up && isWalkable(tileAt(blueprint, ex.floor, up.x, up.y))) {
    ex.x = up.x;
    ex.y = up.y;
    return true;
  }

  // Any walkable cell
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (isWalkable(tileAt(blueprint, ex.floor, x, y))) {
        ex.x = x;
        ex.y = y;
        return true;
      }
    }
  }
  return true;
}

function checkHazards(ex, triggeredSet, onTrap, onChest, onlyKind) {
  const h = ex.house;
  if (!h) return;
  for (const raw of h.traps) {
    const tr = normalizeTrap(raw);
    if (!tr) continue;
    if (onlyKind && tr.kind !== onlyKind) continue;
    if (tr.floor === ex.floor && tr.x === ex.x && tr.y === ex.y) {
      const key = `${tr.floor},${tr.x},${tr.y}`;
      if (!triggeredSet.has(key)) {
        triggeredSet.add(key);
        ex.triggered.add(key);
        onTrap(tr, key);
      }
    }
  }
  if (h.chest && h.chest.floor === ex.floor && h.chest.x === ex.x && h.chest.y === ex.y) {
    if (!ex.foundChest) {
      ex.foundChest = true;
      onChest();
    }
  }
}


/* ---------- Cross-match COM memory (localStorage) ---------- */
const COM_MEMORY_KEY = 'househouse-com-memory-v1';
const LEGACY_TRAP_HEAT_KEY = 'househouse-player-trap-heat-v1';
const COM_HEAT_CELL_CAP = 18;
const COM_PATH_HEAT_CELL_CAP = 24;
const COM_LEVEL_MAX = 11; // 1 + min(10, floor(matches/2))
/**
 * fair:2 = memory holds only what a human could learn under the same conditions:
 *   trapHeat  = your traps COM actually stepped on
 *   safeHeat  = tiles of your house COM walked on without a trap (known-safe)
 *   chestHeat = your chest (revealed to both sides at match end)
 *   pathHeat  = where you walked in COM's house (shown on COM's screen, like yours)
 * Older memory (no fair marker) may contain positions learned by peeking at the whole
 * layout: it is backed up to *_legacy_bak and its trap data is no longer used.
 */
const COM_MEMORY_FAIR = 2;
const COM_MEMORY_LEGACY_BAK_KEY = 'househouse-com-memory-v1_legacy_bak';
const LEGACY_TRAP_HEAT_BAK_KEY = 'househouse-player-trap-heat-v1_legacy_bak';
const COM_SAFE_HEAT_CELL_CAP = 18;

function emptyComMemory() {
  return {
    fair: COM_MEMORY_FAIR,
    matches: 0,
    trapHeat: {},
    safeHeat: {},
    chestHeat: {},
    pathHeat: {},
    level: 1,
  };
}

/** Back up + retire memory saved before fair-play rules (runs once per device). */
function retireLegacyComMemory() {
  try {
    const legacyHeat = localStorage.getItem(LEGACY_TRAP_HEAT_KEY);
    if (legacyHeat != null) {
      if (localStorage.getItem(LEGACY_TRAP_HEAT_BAK_KEY) == null) localStorage.setItem(LEGACY_TRAP_HEAT_BAK_KEY, legacyHeat);
      localStorage.removeItem(LEGACY_TRAP_HEAT_KEY);
    }
    const raw = localStorage.getItem(COM_MEMORY_KEY);
    if (!raw) return;
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || Array.isArray(o) || Number(o.fair) >= COM_MEMORY_FAIR) return;
    if (localStorage.getItem(COM_MEMORY_LEGACY_BAK_KEY) == null) localStorage.setItem(COM_MEMORY_LEGACY_BAK_KEY, raw);
    // Keep only information that was always fair: match count, revealed chests, your path in COM's house.
    // Trap positions can't be told apart from peeked ones → cleared.
    const m = Math.max(0, Math.floor(Number(o.matches) || 0));
    localStorage.setItem(COM_MEMORY_KEY, JSON.stringify({
      fair: COM_MEMORY_FAIR,
      matches: m,
      trapHeat: {},
      safeHeat: {},
      chestHeat: sanitizeHeatMap(o.chestHeat, COM_HEAT_CELL_CAP),
      pathHeat: sanitizeHeatMap(o.pathHeat, COM_PATH_HEAT_CELL_CAP),
      level: comLevelFromMatches(m),
    }));
  } catch (_) { /* ignore */ }
}

function comLevelFromMatches(matches) {
  const m = Math.max(0, Math.floor(Number(matches) || 0));
  return 1 + Math.min(10, Math.floor(m / 2));
}

function sanitizeHeatMap(o, cap) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (typeof k !== 'string' || !/^\d+,\d+,\d+$/.test(k)) continue;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) continue;
    out[k] = Math.min(cap, Math.floor(n));
  }
  return out;
}

function loadComMemory() {
  retireLegacyComMemory();
  try {
    const raw = localStorage.getItem(COM_MEMORY_KEY);
    if (raw) {
      const o = JSON.parse(raw);
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        const mem = emptyComMemory();
        mem.matches = Math.max(0, Math.floor(Number(o.matches) || 0));
        mem.trapHeat = sanitizeHeatMap(o.trapHeat, COM_HEAT_CELL_CAP);
        mem.safeHeat = sanitizeHeatMap(o.safeHeat, COM_SAFE_HEAT_CELL_CAP);
        mem.chestHeat = sanitizeHeatMap(o.chestHeat, COM_HEAT_CELL_CAP);
        mem.pathHeat = sanitizeHeatMap(o.pathHeat, COM_PATH_HEAT_CELL_CAP);
        mem.level = comLevelFromMatches(mem.matches);
        return mem;
      }
    }
  } catch {
    /* fall through */
  }
  // Legacy trap-only heat (peeked layouts) is backed up by retireLegacyComMemory and not used.
  return emptyComMemory();
}

function saveComMemory(mem) {
  try {
    const clean = {
      fair: COM_MEMORY_FAIR,
      matches: Math.max(0, Math.floor(Number(mem.matches) || 0)),
      trapHeat: sanitizeHeatMap(mem.trapHeat, COM_HEAT_CELL_CAP),
      safeHeat: sanitizeHeatMap(mem.safeHeat, COM_SAFE_HEAT_CELL_CAP),
      chestHeat: sanitizeHeatMap(mem.chestHeat, COM_HEAT_CELL_CAP),
      pathHeat: sanitizeHeatMap(mem.pathHeat, COM_PATH_HEAT_CELL_CAP),
      level: comLevelFromMatches(mem.matches),
    };
    localStorage.setItem(COM_MEMORY_KEY, JSON.stringify(clean));
  } catch {
    /* ignore quota / private mode */
  }
}

function bumpHeatMap(map, key, amount, cap) {
  map[key] = Math.min(cap, (map[key] || 0) + amount);
}

/**
 * Fair-play memory (same information a human opponent would have):
 * at match END, COM remembers only the player's traps it actually stepped on
 * this match, plus the player's chest (both chests are revealed to both sides
 * when a match ends). Untriggered trap positions are never recorded.
 */
function recordObservedPlayerHouse(mem, house, triggeredKeys, walkedKeys) {
  if (!mem || !house) return;
  if (!mem.safeHeat) mem.safeHeat = {};
  // Tiles COM walked on without anything happening = known-safe (a human remembers these too)
  if (walkedKeys) {
    for (const k of walkedKeys) {
      if (triggeredKeys && triggeredKeys.has(k)) continue;
      bumpHeatMap(mem.safeHeat, k, 1, COM_SAFE_HEAT_CELL_CAP);
    }
  }
  // A trap on a tile believed safe: forget that it was safe
  if (triggeredKeys) for (const k of triggeredKeys) delete mem.safeHeat[k];
  if (Array.isArray(house.traps) && triggeredKeys) {
    for (const raw of house.traps) {
      const tr = normalizeTrap(raw);
      if (!tr) continue;
      const k = `${tr.floor},${tr.x},${tr.y}`;
      if (!triggeredKeys.has(k)) continue;
      // Weight 2: a trap you actually stepped on is remembered strongly
      bumpHeatMap(mem.trapHeat, k, 2, COM_HEAT_CELL_CAP);
    }
  }
  if (house.chest && Number.isFinite(house.chest.floor)) {
    const c = house.chest;
    bumpHeatMap(mem.chestHeat, `${c.floor},${c.x},${c.y}`, 1, COM_HEAT_CELL_CAP);
  }
}

/** Light pathHeat bump while the player explores (sampled). */
function maybeRecordPlayerPathHeat(ex) {
  if (S.mode !== 'com' || !ex || ex !== S.me) return;
  if (!S._comMemory) return;
  // Sample ~1/3 of successful steps to avoid spam
  if (Math.random() > 0.34) return;
  const k = `${ex.floor},${ex.x},${ex.y}`;
  if (!S._comMemory.pathHeat) S._comMemory.pathHeat = {};
  bumpHeatMap(S._comMemory.pathHeat, k, 1, COM_PATH_HEAT_CELL_CAP);
  S._pathHeatDirty = true;
}

function flushPathHeatToStorage() {
  if (!S._pathHeatDirty || !S._comMemory) return;
  const mem = loadComMemory();
  mem.pathHeat = sanitizeHeatMap(S._comMemory.pathHeat, COM_PATH_HEAT_CELL_CAP);
  mem.level = comLevelFromMatches(mem.matches);
  saveComMemory(mem);
  S._pathHeatDirty = false;
}

function finalizeComMatchMemory() {
  if (S.mode !== 'com') return;
  const mem = loadComMemory();
  // Only what COM observed this match (triggered traps + end-of-match chest reveal)
  recordObservedPlayerHouse(mem, S.myHouse, S.foeTriggered, S.foe && S.foe.visited);
  // PathHeat was bumped only on S._comMemory during the match
  if (S._comMemory && S._comMemory.pathHeat) {
    mem.pathHeat = sanitizeHeatMap(S._comMemory.pathHeat, COM_PATH_HEAT_CELL_CAP);
  }
  mem.matches = (mem.matches || 0) + 1;
  mem.level = comLevelFromMatches(mem.matches);
  saveComMemory(mem);
  S._comMemory = mem;
  S._pathHeatDirty = false;
  refreshComMemoryUi();
}

function comMemoryLevel() {
  if (S._comMemory && S._comMemory.level) return S._comMemory.level;
  return loadComMemory().level || 1;
}

function trapHeatAt(floor, x, y) {
  const heat = (S._comMemory && S._comMemory.trapHeat) || {};
  return heat[`${floor},${x},${y}`] || 0;
}

function chestHeatAt(floor, x, y) {
  const heat = (S._comMemory && S._comMemory.chestHeat) || {};
  return heat[`${floor},${x},${y}`] || 0;
}

function safeHeatAt(floor, x, y) {
  const heat = (S._comMemory && S._comMemory.safeHeat) || {};
  return heat[`${floor},${x},${y}`] || 0;
}

function pathHeatAt(floor, x, y) {
  const heat = (S._comMemory && S._comMemory.pathHeat) || {};
  return heat[`${floor},${x},${y}`] || 0;
}

function refreshComMemoryUi() {
  const mem = S._comMemory || loadComMemory();
  const lv = mem.level || 1;
  const m = mem.matches || 0;
  const line = `COM記憶 Lv.${lv}（対戦${m}回）`;
  refreshEnemyLvUi();
  const titleEl = $('title-com-memory');
  if (titleEl) {
    titleEl.textContent = line;
    titleEl.classList.remove('hidden');
  }
  const setupEl = $('setup-com-memory');
  if (setupEl) {
    if (S.mode === 'com') {
      const r = tierRecord();
      setupEl.textContent = `敵Lv ${S.phase === 'match' && S._enemyLv ? S._enemyLv : enemyLevelFor(r, comTier())}（勝率 ${winRateText(r)}）・${line}`;
      setupEl.classList.remove('hidden');
    } else {
      setupEl.classList.add('hidden');
    }
  }
}


/* ---------- COM win rate → enemy level (敵Lv 1–100), two difficulties like スペーストリックバトル ----------
 * 普通レベル (練習用, tier key 'com' = the existing record, never reset) : Lv 1 … 70
 * ランカーレベル (ランキング, tier key 'strong', new)                     : Lv 30 … 100
 * Each difficulty has its OWN win/loss record. Only ランカーレベル counts for the 3連勝 ranking.
 * Record: COM matches ONLY (online / room / matchmaking / local practice are never counted).
 * Keys (never rename): COM_RECORD_KEY + COM_RECORD_BAK_KEY (previous value, written first).
 * Counts never decrease: every save merges with what is stored (per tier, the record with more matches wins).
 *
 * Enemy level formula (smoothed so the first few matches don't jump):
 *   p  = (wins + 8) / (wins + losses + 16)      … Bayesian prior of 16 matches at 50%
 *   t  = clamp((p - 0.5) / 0.35, 0, 1)
 *   Lv = lo + round((hi - lo) * t)               … 普通 lo=1,hi=70 / ランカー lo=30,hi=100
 *   → win rate ≤ 50% stays at the lowest level; a smoothed win rate of 85% reaches the top.
 * The level changes ONLY how the COM plays (step pace, missteps, how much it trusts what it has
 * learned the fair way, trap-placement judgment, floor hunches, and — below Lv30 — the easing) — never HP,
 * damage, trap count, rules or points. See aiSkillT() and generateComHouse(..., { skill, ease }).
 */
const COM_RECORD_KEY = 'househouse-com-record-v1';
const COM_RECORD_BAK_KEY = 'househouse-com-record-v1-bak';
const COM_TIER_LABEL = { com: '普通レベル', strong: 'ランカーレベル' };
const COM_LV_RANGE = { com: [1, 70], strong: [30, 100] };
/** Tier key of the difficulty chosen for the current / next COM match. */
function comTier() { return S.comDiff === 'strong' ? 'strong' : 'com'; }
const ENEMY_LV_MAX = 100;
const ENEMY_LV_PRIOR = 16; // prior matches at 50% (a single early win moves the level only ~Lv9, not ~Lv14)
const ENEMY_LV_SPAN = 0.35; // smoothed win rate 50% → Lv1, 85% → Lv100

function cleanTierRec(o) {
  const w = Math.max(0, Math.floor(Number(o && o.w) || 0));
  const l = Math.max(0, Math.floor(Number(o && o.l) || 0));
  return { w, l };
}
function readComRecordKey(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const out = {};
    for (const [k, v] of Object.entries(o)) if (/^[a-z0-9_-]{1,16}$/.test(k) && v && typeof v === 'object') out[k] = cleanTierRec(v);
    return out;
  } catch { return null; }
}
/** Per tier keep the record with more matches (never decreases). */
function mergeComRecords(a, b) {
  const out = {};
  for (const src of [a || {}, b || {}]) {
    for (const [k, v] of Object.entries(src)) {
      const cur = out[k];
      if (!cur || v.w + v.l > cur.w + cur.l || (v.w + v.l === cur.w + cur.l && v.w > cur.w)) out[k] = cleanTierRec(v);
    }
  }
  return out;
}
function loadComRecord() {
  return mergeComRecords(readComRecordKey(COM_RECORD_KEY), readComRecordKey(COM_RECORD_BAK_KEY));
}
function saveComRecord(rec) {
  try {
    const prevRaw = localStorage.getItem(COM_RECORD_KEY);
    const merged = mergeComRecords(loadComRecord(), rec);
    if (prevRaw != null) localStorage.setItem(COM_RECORD_BAK_KEY, prevRaw);
    localStorage.setItem(COM_RECORD_KEY, JSON.stringify(merged));
  } catch { /* ignore quota / private mode */ }
}
function tierRecord(tier = comTier()) {
  return cleanTierRec(loadComRecord()[tier]);
}
function enemyLevelFor(r, tier = comTier()) {
  const w = r.w || 0;
  const n = w + (r.l || 0);
  const p = (w + ENEMY_LV_PRIOR / 2) / (n + ENEMY_LV_PRIOR);
  const t = Math.max(0, Math.min(1, (p - 0.5) / ENEMY_LV_SPAN));
  const [lo, hi] = COM_LV_RANGE[tier] || COM_LV_RANGE.com;
  return Math.max(1, Math.min(ENEMY_LV_MAX, lo + Math.round((hi - lo) * t)));
}
function winRateText(r) {
  const n = r.w + r.l;
  return n ? `${Math.round((r.w / n) * 100)}%` : '--%';
}
/** COM match end only. Returns { before, after } enemy level. */
function recordComResult(iWon) {
  if (S.mode !== 'com') return null;
  const tier = comTier();
  const rec = loadComRecord();
  const r = cleanTierRec(rec[tier]);
  const before = enemyLevelFor(r, tier);
  if (iWon) r.w += 1; else r.l += 1;
  rec[tier] = r;
  saveComRecord(rec);
  const after = enemyLevelFor(tierRecord(tier), tier);
  return { before, after };
}
/** Enemy level used by the COM in the current / next COM match. */
function currentEnemyLevel() {
  return enemyLevelFor(tierRecord(), comTier());
}
function refreshEnemyLvUi() {
  for (const [tier, rowId, btnId] of [['com', 'title-lv-com', 'btn-com-lv'], ['strong', 'title-lv-strong', 'btn-com-strong-lv']]) {
    const r = tierRecord(tier);
    const lv = enemyLevelFor(r, tier);
    const row = $(rowId);
    if (row) {
      row.innerHTML = `<b class="tl-tier">${COM_TIER_LABEL[tier]}</b><span class="tl-rate">勝率 ${winRateText(r)}<small>（${r.w}勝${r.l}敗）</small></span><span class="tl-lv">敵Lv ${lv}</span>`;
    }
    const btn = $(btnId);
    if (btn) btn.textContent = `敵Lv ${lv}`;
  }
}

/* ---------- Points wallet (remaining life → points after match) ----------
 * NEVER rename POINTS_KEY — that would wipe player points on update.
 * Backup: POINTS_BAK_KEY. Never clear storage / never one-shot reset to 0.
 * Accidental decreases blocked unless opts.allowDecrease (shop purchase only).
 */
const POINTS_KEY = 'househouse-points-v1';
const POINTS_BAK_KEY = 'househouse-points-v1-bak';

function readPointsKey(key) {
  try {
    const n = parseInt(localStorage.getItem(key), 10);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  } catch {
    return null;
  }
}

function loadPoints() {
  const primary = readPointsKey(POINTS_KEY);
  if (primary != null) return primary;
  const bak = readPointsKey(POINTS_BAK_KEY);
  if (bak != null) {
    try { localStorage.setItem(POINTS_KEY, String(bak)); } catch { /* ignore */ }
    return bak;
  }
  return 0;
}

function savePoints(n, opts = {}) {
  const next = Math.max(0, Math.floor(Number(n) || 0));
  try {
    const prev = readPointsKey(POINTS_KEY);
    if (prev != null && prev > next && !opts.allowDecrease) {
      // Guard: code bug / bad call must not erase earned points
      return;
    }
    if (prev != null) {
      try { localStorage.setItem(POINTS_BAK_KEY, String(prev)); } catch { /* ignore */ }
    }
    localStorage.setItem(POINTS_KEY, String(next));
  } catch {
    /* ignore quota / private mode */
  }
}

/** Points are awarded ONLY in COM matches: human-vs-human (online / room / matchmaking / local)
 *  gives nothing — PvP rewards are easy to cheat. Returns 'pvp' for those matches. */
function isPointsMatch() {
  return S.mode === 'com';
}

/** Point multiplier of the COM difficulty: 普通レベル ×1, ランカーレベル ×3. */
function comPointMult() { return S.mode === 'com' && comTier() === 'strong' ? 3 : 1; }

/** COM win only: 1 heart = 1 point (×3 at ランカーレベル); half-hearts use Math.round (e.g. 7.5 → 8) BEFORE the
 *  multiplier. Loss → 0. */
function awardMatchPointsFromHp(iWon) {
  if (!isPointsMatch()) {
    S._pointsGained = 'pvp';
    return 0;
  }
  S._pointsMult = comPointMult();
  const gained = iWon ? Math.max(0, Math.round(S.myHp)) * S._pointsMult : 0;
  S._pointsGained = gained;
  if (gained > 0) {
    const total = loadPoints() + gained;
    savePoints(total);
  }
  return gained;
}

/* サンタのポイント（nk-santa-pt.js）：サーバーが決めたポイントを足す（タイトル表示中だけ出る） */
window.__nkAddPt = (n) => {
  const gain = Math.max(0, Math.min(100, Math.floor(Number(n) || 0)));
  if (!gain) return null;
  const total = loadPoints() + gain;
  savePoints(total);
  try { refreshPointsUi(); } catch { /* ignore */ }
  return loadPoints();
};

function refreshPointsUi(gained) {
  const total = loadPoints();
  const titleEl = $('title-points');
  if (titleEl) titleEl.textContent = 'ポイント ' + total;
  const resEl = $('result-points');
  if (resEl) {
    resEl.textContent = 'ポイント ' + total;
    // PvP result: no points talk at all (balance hidden too) — COM results unchanged
    resEl.classList.toggle('hidden', gained === 'pvp');
  }
  const shopEl = $('shop-points');
  if (shopEl) shopEl.textContent = 'ポイント ' + total;
  const gainEl = $('result-points-gain');
  if (gainEl) {
    if (gained === 'pvp') {
      gainEl.textContent = '';
      gainEl.classList.add('hidden');
    } else if (typeof gained === 'number' && gained > 0) {
      gainEl.textContent = (S._pointsMult === 3 ? '勝利ボーナス：ライフ残り ×3 → +' : '勝利ボーナス：ライフ残り → +') + gained + ' pt';
      gainEl.classList.remove('hidden');
    } else if (typeof gained === 'number' && gained === 0) {
      gainEl.textContent = '敗北のためポイントなし';
      gainEl.classList.remove('hidden');
    } else {
      gainEl.textContent = '';
      gainEl.classList.add('hidden');
    }
  }
}

/* ---------- House skin shop (cosmetic only) ---------- */
const OWNED_HOUSES_KEY = 'househouse-houses-owned-v1';
const SELECTED_HOUSE_KEY = 'househouse-house-selected-v1';

function loadOwnedHouses() {
  try {
    const raw = localStorage.getItem(OWNED_HOUSES_KEY);
    let arr = raw ? JSON.parse(raw) : ['basic'];
    if (!Array.isArray(arr)) arr = ['basic'];
    const valid = new Set(HOUSE_SKINS.map((s) => s.id));
    arr = arr.filter((id) => valid.has(id));
    if (!arr.includes('basic')) arr.unshift('basic');
    return arr;
  } catch {
    return ['basic'];
  }
}

function saveOwnedHouses(ids) {
  try {
    const uniq = [...new Set(ids)];
    if (!uniq.includes('basic')) uniq.unshift('basic');
    localStorage.setItem(OWNED_HOUSES_KEY, JSON.stringify(uniq));
  } catch {
    /* ignore */
  }
}

function loadSelectedHouseId() {
  try {
    const id = localStorage.getItem(SELECTED_HOUSE_KEY) || 'basic';
    const owned = loadOwnedHouses();
    return owned.includes(id) ? id : 'basic';
  } catch {
    return 'basic';
  }
}

function saveSelectedHouseId(id) {
  try {
    localStorage.setItem(SELECTED_HOUSE_KEY, id);
  } catch {
    /* ignore */
  }
}

/** Player cosmetic skin for myHouse views. Opponent/COM stays basic. */
function playerSkinId() {
  return loadSelectedHouseId();
}

function buyHouseSkin(skinId) {
  const skin = getHouseSkin(skinId);
  if (!skin || skin.id === 'basic') return { ok: false, msg: '購入不要です' };
  const owned = loadOwnedHouses();
  if (owned.includes(skin.id)) return { ok: false, msg: 'すでに所持しています' };
  const pts = loadPoints();
  if (pts < skin.price) return { ok: false, msg: 'ポイントが足りません' };
  savePoints(pts - skin.price, { allowDecrease: true });
  owned.push(skin.id);
  saveOwnedHouses(owned);
  saveSelectedHouseId(skin.id);
  refreshPointsUi();
  return { ok: true };
}

function equipHouseSkin(skinId) {
  const owned = loadOwnedHouses();
  if (!owned.includes(skinId)) return { ok: false, msg: '未所持です' };
  saveSelectedHouseId(skinId);
  return { ok: true };
}


/* Shop thumbnail: inline SVG exterior illustration per house skin */
const HOUSE_ICON_SVG = {
  basic: `<rect width="64" height="64" fill="#9fd3f0"/><rect y="50" width="64" height="14" fill="#7cbf5a"/>
    <rect x="16" y="30" width="32" height="22" fill="#f1dcb0" stroke="#6b4a2b" stroke-width="1.5"/>
    <polygon points="11,32 32,14 53,32" fill="#c0503a" stroke="#6b2a1f" stroke-width="1.5" stroke-linejoin="round"/>
    <rect x="28" y="38" width="9" height="14" fill="#8a5a33"/><rect x="19" y="35" width="7" height="7" fill="#bfe3ff" stroke="#6b4a2b"/>
    <rect x="40" y="35" width="6" height="7" fill="#bfe3ff" stroke="#6b4a2b"/>`,
  cottage: `<rect width="64" height="64" fill="#ffd9a8"/><circle cx="52" cy="12" r="6" fill="#fff3b0"/><rect y="50" width="64" height="14" fill="#8ccf62"/>
    <rect x="15" y="30" width="34" height="22" fill="#a8703f" stroke="#5a3418" stroke-width="1.5"/>
    <path d="M15 36H49M15 42H49M15 47H49" stroke="#7a4a24" stroke-width="1"/>
    <path d="M8 33 Q32 6 56 33 Z" fill="#d9b25a" stroke="#8a6a24" stroke-width="1.5"/>
    <path d="M16 26 Q32 14 48 26" stroke="#b08a34" fill="none"/>
    <rect x="41" y="12" width="5" height="10" fill="#7a4a3a"/>
    <rect x="28" y="39" width="9" height="13" rx="4" fill="#5a3418"/>
    <rect x="18" y="35" width="7" height="6" fill="#ffe8a0" stroke="#5a3418"/><rect x="40" y="35" width="6" height="6" fill="#ffe8a0" stroke="#5a3418"/>
    <circle cx="10" cy="49" r="4" fill="#e85a7a"/><circle cx="54" cy="49" r="4" fill="#f0c040"/>`,
  mansion: `<rect width="64" height="64" fill="#5a5f8a"/><circle cx="50" cy="12" r="5" fill="#f2f0d0"/><rect y="52" width="64" height="12" fill="#3f6a3a"/>
    <rect x="8" y="26" width="48" height="27" fill="#e8dcc4" stroke="#4a3a2a" stroke-width="1.5"/>
    <polygon points="6,27 32,12 58,27" fill="#4a3f5a" stroke="#2a2030" stroke-width="1.5"/>
    <rect x="27" y="6" width="10" height="14" fill="#e8dcc4" stroke="#4a3a2a"/><polygon points="25,7 32,1 39,7" fill="#4a3f5a"/>
    <g fill="#ffd77a" stroke="#4a3a2a" stroke-width=".8"><rect x="12" y="30" width="6" height="8"/><rect x="21" y="30" width="6" height="8"/><rect x="37" y="30" width="6" height="8"/><rect x="46" y="30" width="6" height="8"/>
    <rect x="12" y="42" width="6" height="8"/><rect x="46" y="42" width="6" height="8"/></g>
    <path d="M28 53V44a4 4 0 0 1 8 0V53Z" fill="#7a2a34"/>
    <path d="M22 41H42" stroke="#4a3a2a"/><rect x="23" y="41" width="2" height="12" fill="#fff"/><rect x="39" y="41" width="2" height="12" fill="#fff"/>`,
  villa: `<rect width="64" height="64" fill="#8fd6ff"/><rect y="44" width="64" height="20" fill="#6fcf6a"/>
    <rect x="6" y="22" width="40" height="24" fill="#fafafa" stroke="#7a7a7a" stroke-width="1.2"/>
    <rect x="30" y="14" width="22" height="32" fill="#fff6e6" stroke="#7a7a7a" stroke-width="1.2"/>
    <rect x="4" y="19" width="44" height="4" fill="#c99a3a"/><rect x="28" y="11" width="26" height="4" fill="#c99a3a"/>
    <g fill="#5ab4e6"><rect x="10" y="27" width="16" height="9"/><rect x="34" y="19" width="14" height="8"/><rect x="34" y="31" width="14" height="8"/></g>
    <path d="M18 27V36" stroke="#fff"/>
    <ellipse cx="22" cy="55" rx="16" ry="5" fill="#3fb6e8" stroke="#fff" stroke-width="1.5"/>
    <path d="M56 54V36" stroke="#8a5a2a" stroke-width="2"/><path d="M56 36q-8-2-10 4M56 36q8-2 8 4M56 36q-3-6-9-5M56 36q4-6 8-4" stroke="#2f9a3a" stroke-width="2.5" fill="none"/>`,
  castle_keep: `<rect width="64" height="64" fill="#bcd8e8"/><rect y="54" width="64" height="10" fill="#8a8a8a"/>
    <polygon points="10,56 54,56 50,46 14,46" fill="#9a9a96" stroke="#555" stroke-width="1"/>
    <rect x="16" y="36" width="32" height="10" fill="#f4f1ea" stroke="#333" stroke-width="1"/>
    <path d="M8 38 Q32 30 56 38 L50 33 H14 Z" fill="#3a3f4a"/>
    <rect x="20" y="24" width="24" height="10" fill="#f4f1ea" stroke="#333" stroke-width="1"/>
    <path d="M12 26 Q32 18 52 26 L46 21 H18 Z" fill="#3a3f4a"/>
    <rect x="24" y="13" width="16" height="9" fill="#f4f1ea" stroke="#333" stroke-width="1"/>
    <path d="M18 15 Q32 7 46 15 L40 8 H24 Z" fill="#3a3f4a"/>
    <g fill="#333"><rect x="22" y="39" width="4" height="4"/><rect x="30" y="39" width="4" height="4"/><rect x="38" y="39" width="4" height="4"/><rect x="26" y="27" width="3" height="4"/><rect x="35" y="27" width="3" height="4"/></g>`,
  osaka: `<rect width="64" height="64" fill="#3a8fd8"/><rect y="54" width="64" height="10" fill="#4a7a3a"/>
    <polygon points="8,56 56,56 51,46 13,46" fill="#a8a29a" stroke="#555"/>
    <rect x="15" y="36" width="34" height="10" fill="#fff" stroke="#222"/>
    <path d="M6 38 Q32 29 58 38 L51 33 H13 Z" fill="#1f5a4a"/>
    <rect x="19" y="24" width="26" height="10" fill="#fff" stroke="#222"/>
    <path d="M10 26 Q32 17 54 26 L47 21 H17 Z" fill="#1f5a4a"/>
    <rect x="23" y="13" width="18" height="9" fill="#1f2a2a" stroke="#d4a017"/>
    <path d="M16 15 Q32 6 48 15 L42 8 H22 Z" fill="#1f5a4a" stroke="#f5c518" stroke-width="1"/>
    <g fill="#f5c518"><path d="M20 9 q-3 -5 1 -8 q1 4 2 6z"/><path d="M44 9 q3 -5 -1 -8 q-1 4 -2 6z"/>
    <rect x="25" y="16" width="14" height="2"/><rect x="21" y="28" width="22" height="1.5"/><rect x="17" y="40" width="30" height="1.5"/></g>
    <g fill="#222"><rect x="21" y="42" width="4" height="3"/><rect x="30" y="42" width="4" height="3"/><rect x="39" y="42" width="4" height="3"/></g>`,
};

function houseIconSvg(id) {
  const body = HOUSE_ICON_SVG[id] || HOUSE_ICON_SVG.basic;
  return `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" aria-hidden="true">${body}</svg>`;
}

function openHouseShop() {
  S.phase = 'shop';
  showScreen('screen-shop');
  renderHouseShop();
  refreshPointsUi();
  requestAnimationFrame(() => attachScrollHint($('shop-list')));
}

function renderHouseShop() {
  const list = $('shop-list');
  if (!list) return;
  const owned = new Set(loadOwnedHouses());
  const selected = loadSelectedHouseId();
  const pts = loadPoints();
  list.innerHTML = '';
  for (const skin of HOUSE_SKINS) {
    const row = document.createElement('div');
    row.className = 'shop-item' + (selected === skin.id ? ' equipped' : '');
    row.dataset.skinId = skin.id;

    const swatch = document.createElement('div');
    swatch.className = 'shop-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    swatch.innerHTML = houseIconSvg(skin.id);
    if (selected === skin.id || owned.has(skin.id) || skin.price > 0) {
      const badge = document.createElement('span');
      badge.className = 'shop-badge ' + (selected === skin.id ? 'is-eq' : owned.has(skin.id) ? 'is-own' : 'is-lock');
      badge.textContent = selected === skin.id ? '装備中' : owned.has(skin.id) ? '所持' : '🔒';
      swatch.appendChild(badge);
    }

    const info = document.createElement('div');
    info.className = 'shop-item-info';
    const name = document.createElement('div');
    name.className = 'shop-item-name';
    name.textContent = skin.name;
    const desc = document.createElement('div');
    desc.className = 'shop-item-desc';
    desc.textContent = skin.desc || '';
    const price = document.createElement('div');
    price.className = 'shop-item-price';
    if (skin.price <= 0) price.textContent = '無料';
    else if (owned.has(skin.id)) price.textContent = '所持済み';
    else price.textContent = skin.price + ' pt';
    info.appendChild(name);
    info.appendChild(desc);
    info.appendChild(price);

    const actions = document.createElement('div');
    actions.className = 'shop-item-actions';
    if (owned.has(skin.id)) {
      const eq = document.createElement('button');
      eq.type = 'button';
      eq.className = 'btn btn-compact ' + (selected === skin.id ? 'btn-primary' : 'btn-ghost');
      eq.textContent = selected === skin.id ? '装備中' : '装備';
      eq.disabled = selected === skin.id;
      eq.dataset.action = 'equip';
      eq.dataset.skinId = skin.id;
      actions.appendChild(eq);
    } else {
      const buy = document.createElement('button');
      buy.type = 'button';
      buy.className = 'btn btn-compact btn-primary';
      buy.textContent = '購入';
      buy.disabled = pts < skin.price;
      buy.dataset.action = 'buy';
      buy.dataset.skinId = skin.id;
      actions.appendChild(buy);
    }

    row.appendChild(swatch);
    row.appendChild(info);
    row.appendChild(actions);
    list.appendChild(row);
  }
}

function onShopListClick(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  const skinId = btn.dataset.skinId;
  if (action === 'buy') {
    const r = buyHouseSkin(skinId);
    if (r.ok) sfx('tap');
    else sfx('tap');
    renderHouseShop();
    refreshPointsUi();
    const st = $('shop-status');
    if (st) {
      st.textContent = r.ok ? '購入して装備しました！' : (r.msg || '');
      st.className = 'status-msg' + (r.ok ? '' : ' warn');
    }
  } else if (action === 'equip') {
    const r = equipHouseSkin(skinId);
    if (r.ok) sfx('tap');
    renderHouseShop();
    const st = $('shop-status');
    if (st) {
      st.textContent = r.ok ? '装備しました' : (r.msg || '');
      st.className = 'status-msg';
    }
  }
}


/* ---------- COM / AI explorer (BFS floor-clearing) ---------- */
const AI_DIRS = [[0, -1], [0, 1], [-1, 0], [1, 0]];

function aiNeighbors(floor, x, y) {
  const out = [];
  for (const [dx, dy] of AI_DIRS) {
    const nx = x + dx;
    const ny = y + dy;
    if (isWalkable(tileAt(blueprint, floor, nx, ny))) out.push({ x: nx, y: ny, dx, dy });
  }
  return out;
}

/** Walkable cells on a floor that are not yet in visited. */
/** Walkable cells reachable on a floor from its stairs (or spawn on 1F). Static map only. */
const _aiReachCache = new Map();
function aiReachable(floor) {
  if (_aiReachCache.has(floor)) return _aiReachCache.get(floor);
  const seeds = [];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const t = tileAt(blueprint, floor, x, y);
    if (t === T.STAIRS_UP || t === T.STAIRS_DOWN) seeds.push([x, y]);
  }
  if (floor === 0) { const sp = getSpawn(); seeds.push([sp.x, sp.y]); }
  const seen = new Set();
  const q = seeds.filter(([x, y]) => isWalkable(tileAt(blueprint, floor, x, y)));
  q.forEach(([x, y]) => seen.add(`${x},${y}`));
  while (q.length) {
    const [x, y] = q.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, k = `${nx},${ny}`;
      if (seen.has(k) || !isWalkable(tileAt(blueprint, floor, nx, ny))) continue;
      seen.add(k); q.push([nx, ny]);
    }
  }
  _aiReachCache.set(floor, seen);
  return seen;
}

/** Unvisited, reachable, non-stairs cells (stairs are never exploration goals). */
function aiFloorUnvisited(floor, visited) {
  const reach = aiReachable(floor);
  return aiFloorUnvisitedRaw(floor, visited).filter((c) => {
    if (!reach.has(`${c.x},${c.y}`)) return false;
    const t = tileAt(blueprint, floor, c.x, c.y);
    return t !== T.STAIRS_UP && t !== T.STAIRS_DOWN;
  });
}

function aiFloorUnvisitedRaw(floor, visited) {
  const cells = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (!isWalkable(tileAt(blueprint, floor, x, y))) continue;
      if (!visited.has(`${floor},${x},${y}`)) cells.push({ x, y });
    }
  }
  return cells;
}

/**
 * Cost to enter (floor,x,y). Prefer already-triggered (known-safe) cells.
 * Mild weights: short unknown paths still win; equal-length prefers triggered.
 * Door/spawn caution is a tiny tie-break only (do not trap COM in spawn).
 * Past trap-heat + same-match dangerHeat bias unknowns (no live maphack).
 */
function aiTriggeredCount(ex) {
  if (!ex) return 0;
  if (ex.memory && typeof ex.memory.trapsHit === 'number') return ex.memory.trapsHit;
  let n = 0;
  if (ex.triggered) n = Math.max(n, ex.triggered.size);
  if (ex === S.foe && S.foeTriggered) n = Math.max(n, S.foeTriggered.size);
  return n;
}

/**
 * How strongly COM trusts its memory of traps it actually stepped on in past
 * matches (AI behavior only). Raised when memory became fair-play only
 * (no longer records untriggered trap positions) to keep difficulty similar.
 */
const COM_RECALL_GAIN = 1.0;

/**
 * Enemy-level skill 0..1 for an explorer (0 = Lv1 = the COM's original behaviour, 1 = Lv100).
 * Only the COM in a COM match uses it; test harnesses may set ex.skillOverride.
 */
function aiSkillT(ex) {
  if (ex && typeof ex.skillOverride === 'number') return Math.max(0, Math.min(1, ex.skillOverride));
  if (S.mode !== 'com' || !ex || ex !== S.foe) return 0;
  const lv = S._aiLv || S._enemyLv || 1;
  return Math.max(0, Math.min(1, (lv - 1) / (ENEMY_LV_MAX - 1)));
}

/* ---------- Easy low levels (普通レベル only; ランカーレベル starts at Lv30 = normal strength) ----------
 * While the enemy level is low the COM is weak and it fades smoothly back to its full strength as the level rises:
 * a touch slower steps (≤1.2×), human slips at forks (wrong-looking way, short 0.2–0.5 s "which way?" pause, going to look at another room first), and a house whose
 * chest and traps are placed less cleverly (EASE, 1 at Lv1 → 0, smoothstep). Same HP / damage / trap count / rules.
 *   普通レベル  : EASE = easeCurve(Lv, end Lv30);                COM plays at skill Lv
 *   ランカーレベル: no easing, no bonus (Lv ≥ 30 → EASE 0): COM plays at its plain level strength
 * Level → behaviour is decided once per match (S._aiLv = skill level, S._ease). */
const EASE_END_LV = { com: 30, strong: 30 };
const EASE_MAX = { com: 1, strong: 0 };
const SKILL_BONUS = { com: 0, strong: 0 };
function smooth01(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }
function easeForLevel(lv, tier = 'com') {
  return (EASE_MAX[tier] ?? 1) * (1 - smooth01((lv - 1) / ((EASE_END_LV[tier] || 30) - 1)));
}
/** Behaviour of the COM for an enemy level in a difficulty tier ('com' = 普通, 'strong' = ランカー). */
function comBehaviourFor(lv, tier = 'com') {
  return { aiLv: Math.min(ENEMY_LV_MAX, lv + (SKILL_BONUS[tier] || 0)), ease: easeForLevel(lv, tier) };
}
/** 0..1 easing for an explorer (only the COM in a COM match; test bots never get it). */
const FORK_MISS = 0.12; // extra chance, at a fork, to take a random way instead of the best one (× ease)
const DETOUR_P = 0.16; // per step: go look at another (random unexplored) spot first (× ease)
function aiEase(ex) {
  if (ex && typeof ex.skillOverride === 'number') return 0;
  if (S.mode !== 'com' || !ex || ex !== S.foe) return 0;
  return S._ease || 0;
}
/** Open (walkable) ways onward from the COM's cell, not counting the way it just came from (a fork has ≥ 2). */
function aiForwardOptions(ex) {
  const m = ex && ex.memory;
  return aiNeighbors(ex.floor, ex.x, ex.y)
    .filter((n) => !(m && m.lastDx === -n.dx && m.lastDy === -n.dy));
}
/** Easy levels: a short, human "which way?" pause (0.2–0.5 s) at a fork only — never a long stop, never mid-corridor. */
function aiPauseAfterStep(ex) {
  const e = aiEase(ex);
  const mm = ex && ex.memory;
  if (e <= 0 || !mm) return 0;
  if (mm.pauseCool > 0) { mm.pauseCool--; return 0; } // never stop-and-go: at most one pause per ~7 steps
  if (Math.random() >= 0.45 * e) return 0;
  // a real choice: at least two ways onward that it has not walked yet
  const fresh = aiForwardOptions(ex).filter((n) => !(ex.visited && ex.visited.has(`${ex.floor},${n.x},${n.y}`)));
  if (fresh.length < 2) return 0;
  mm.pauseCool = 6;
  return Math.round(200 + Math.random() * 300);
}
/** No head-start delay: the COM starts walking right away (a person starts moving at once). */
function aiFirstDelayMs() {
  return 0;
}
/**
 * Judgment level 0..1 = memory level (matches played, as before) raised toward 1 by skill:
 * how strongly COM trusts routes/traps it learned the fair way, and how safe its routes are.
 * Never adds information — with an empty memory only the same-match caution is affected.
 */
function aiLvT(ex) {
  const memT = Math.min(1, (comMemoryLevel() - 1) / 10);
  const sk = aiSkillT(ex);
  return (memT + (1 - memT) * sk) * (1 - 0.6 * aiEase(ex));
}

function aiEnterCost(ex, floor, x, y) {
  const lvT = aiLvT(ex); // memory Lv1 & 敵Lv1 → 0 … 1
  if (aiIsCellTriggered(ex, floor, x, y)) {
    // Prefer known-safe highways more as level / traps-hit rise
    const trigN = aiTriggeredCount(ex);
    const base = 0.75 - Math.min(trigN, 10) * 0.022 - lvT * 0.12;
    return Math.max(0.42, base);
  }
  const key = `${floor},${x},${y}`;
  const visited = ex && ex.visited && ex.visited.has(key);
  // Experience (敵Lv): people usually hide traps next to doors, spawn exits and stairs — an
  // experienced player steps around those spots when another way exists, and sticks to tiles it
  // already walked. Pure rule of thumb from the visible map; never looks at where traps really are.
  // Fewer careless routes at high Lv: linear + squared term (smooth, monotonic, strongest near Lv100).
  const sk = aiSkillT(ex);
  const sk2 = sk * sk;
  let c = visited ? 1.0 : 1.3 + sk * 0.25;
  if (!visited && (aiIsDoorAdjacent(floor, x, y) || aiNearSpawnExit(floor, x, y))) {
    c += 0.05 + sk * 0.45 + sk2 * 0.4;
  }
  if (!visited && sk > 0 && aiIsStairsAdjacent(floor, x, y)) c += sk * 0.3 + sk2 * 0.25;
  // Softlock guard: near spawn, don't over-penalize exit cells
  const nearSpawnSoft = aiNearSpawnExit(floor, x, y) && ex && ex.floor === 0
    && (ex.visited ? ex.visited.size < 14 : true);

  // Cross-match heat: stronger avoidance of unknown high-heat as level rises
  if (!visited && !nearSpawnSoft) {
    const past = trapHeatAt(floor, x, y);
    if (past > 0) {
      // Less forgetting at high 敵Lv: remembered traps weigh up to 1.6× more
      const recall = 1 + sk * 0.6;
      const mult = (0.055 + lvT * 0.045) * COM_RECALL_GAIN * recall;
      const cap = (0.32 + lvT * 0.28) * COM_RECALL_GAIN * recall;
      c += Math.min(cap, past * mult);
    }
    // Remembered as walked safely before (and never trapped there): cheaper, like a human's known route
    const safe = past > 0 ? 0 : safeHeatAt(floor, x, y);
    if (safe > 0) c -= Math.min((0.2 + lvT * 0.15) * (1 + sk * 0.5), safe * (0.04 + lvT * 0.03) * (1 + sk * 0.5));
  } else if (!visited && nearSpawnSoft) {
    const past = trapHeatAt(floor, x, y);
    if (past > 0) c += Math.min(0.12 * COM_RECALL_GAIN, past * 0.02 * COM_RECALL_GAIN);
  }
  // Same-match dangerHeat (scales mildly with level)
  if (ex && ex.memory && ex.memory.dangerHeat) {
    const dh = ex.memory.dangerHeat[key] || 0;
    // Same-match caution after a hit: up to 1.8× at 敵Lv100 (doesn't shrug off what just happened)
    if (dh > 0) c += Math.min((0.38 + lvT * 0.12) * (1 + sk * 0.8), dh * (1 + lvT * 0.25) * (1 + sk * 0.8));
  }
  return c;
}

/**
 * Reconstruct first step from Dijkstra prev map.
 */
function aiFirstStepFromPrev(prev, sx, sy, goalX, goalY) {
  let cx = goalX;
  let cy = goalY;
  let first = null;
  while (true) {
    const p = prev.get(`${cx},${cy}`);
    if (!p) break;
    first = { dx: p.stepDx, dy: p.stepDy };
    if (p.x === sx && p.y === sy) break;
    cx = p.x;
    cy = p.y;
  }
  return first;
}

/**
 * Weighted shortest path on one floor toward nearest goal.
 * Prefer paths through triggered cells; still explores unvisited goals.
 * Returns first step {dx,dy} or null. Optionally avoid reversing last move.
 */
function aiBfsNextStep(ex, floor, sx, sy, isGoal, preferNotDx, preferNotDy) {
  if (isGoal(sx, sy)) return null;
  const startKey = `${sx},${sy}`;
  const dist = new Map();
  const prev = new Map();
  dist.set(startKey, 0);
  prev.set(startKey, null);
  // Small grid — linear scan for min is fine
  const open = [{ x: sx, y: sy, d: 0 }];
  let found = null;

  while (open.length) {
    let mi = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].d < open[mi].d) mi = i;
    }
    const cur = open.splice(mi, 1)[0];
    const ck = `${cur.x},${cur.y}`;
    if (cur.d > (dist.get(ck) ?? Infinity)) continue;

    if (!(cur.x === sx && cur.y === sy) && isGoal(cur.x, cur.y)) {
      found = { x: cur.x, y: cur.y };
      break;
    }

    for (const n of aiNeighbors(floor, cur.x, cur.y)) {
      const k = `${n.x},${n.y}`;
      const nd = cur.d + aiEnterCost(ex, floor, n.x, n.y);
      if (nd < (dist.get(k) ?? Infinity)) {
        dist.set(k, nd);
        prev.set(k, { x: cur.x, y: cur.y, stepDx: n.dx, stepDy: n.dy });
        open.push({ x: n.x, y: n.y, d: nd });
      }
    }
  }

  if (!found) return null;
  const first = aiFirstStepFromPrev(prev, sx, sy, found.x, found.y);
  if (!first) return null;
  // Prefer not reversing: if first step is reverse and another path exists, try alt
  if (
    preferNotDx != null && preferNotDy != null
    && first.dx === -preferNotDx && first.dy === -preferNotDy
  ) {
    const alt = aiBfsNextStepAvoidReverse(ex, floor, sx, sy, isGoal, preferNotDx, preferNotDy);
    if (alt) return alt;
  }
  return first;
}

/** Weighted search that forbids the immediate reverse as the first edge from start. */
function aiBfsNextStepAvoidReverse(ex, floor, sx, sy, isGoal, lastDx, lastDy) {
  const startKey = `${sx},${sy}`;
  const dist = new Map();
  const prev = new Map();
  dist.set(startKey, 0);
  prev.set(startKey, null);
  const open = [{ x: sx, y: sy, d: 0 }];
  let found = null;

  while (open.length) {
    let mi = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].d < open[mi].d) mi = i;
    }
    const cur = open.splice(mi, 1)[0];
    const ck = `${cur.x},${cur.y}`;
    if (cur.d > (dist.get(ck) ?? Infinity)) continue;

    if (!(cur.x === sx && cur.y === sy) && isGoal(cur.x, cur.y)) {
      found = { x: cur.x, y: cur.y };
      break;
    }

    for (const n of aiNeighbors(floor, cur.x, cur.y)) {
      if (cur.x === sx && cur.y === sy && n.dx === -lastDx && n.dy === -lastDy) continue;
      const k = `${n.x},${n.y}`;
      const nd = cur.d + aiEnterCost(ex, floor, n.x, n.y);
      if (nd < (dist.get(k) ?? Infinity)) {
        dist.set(k, nd);
        prev.set(k, { x: cur.x, y: cur.y, stepDx: n.dx, stepDy: n.dy });
        open.push({ x: n.x, y: n.y, d: nd });
      }
    }
  }

  if (!found) return null;
  return aiFirstStepFromPrev(prev, sx, sy, found.x, found.y);
}

function aiFindTile(floor, kind) {
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (blueprint[floor][y][x] === kind) return { x, y };
    }
  }
  return null;
}

function aiApplyStep(ex, step) {
  if (!step) return false;
  const tk = `${ex.floor},${ex.x + step.dx},${ex.y + step.dy}`;
  const known = !!((ex.visited && ex.visited.has(tk)) || aiIsCellTriggered(ex, ex.floor, ex.x + step.dx, ex.y + step.dy));
  if (tryMove(ex, step.dx, step.dy)) {
    if (ex.memory) ex.memory.lastStepKnown = known;
    ex.memory.lastDx = step.dx;
    ex.memory.lastDy = step.dy;
    ex.memory.stuck = 0;
    if (!ex.memory.recent) ex.memory.recent = [];
    ex.memory.recent.push(`${ex.floor},${ex.x},${ex.y}`);
    if (ex.memory.recent.length > 8) ex.memory.recent.shift();
    return true;
  }
  return false;
}

function aiIsStuck(ex) {
  const r = ex.memory.recent || [];
  if (r.length < 8) return (ex.memory.stuck || 0) >= 6;
  const uniq = new Set(r);
  return uniq.size <= 2 || (ex.memory.stuck || 0) >= 5;
}


/** If already standing on the right stairs for targetFloor, transition now. */

function aiTriggeredSet(ex) {
  const set = new Set();
  if (ex && ex.triggered) {
    for (const k of ex.triggered) set.add(k);
  }
  // COM explores player's house → foeTriggered
  if (ex === S.foe && S.foeTriggered) {
    for (const k of S.foeTriggered) set.add(k);
  }
  if (ex === S.me && S.myTriggered) {
    for (const k of S.myTriggered) set.add(k);
  }
  return set;
}

function aiIsCellTriggered(ex, floor, x, y) {
  const k = `${floor},${x},${y}`;
  if (ex && ex.triggered && ex.triggered.has(k)) return true;
  if (ex === S.foe && S.foeTriggered && S.foeTriggered.has(k)) return true;
  if (ex === S.me && S.myTriggered && S.myTriggered.has(k)) return true;
  return false;
}

function aiIsDoorAdjacent(floor, x, y) {
  for (const [dx, dy] of AI_DIRS) {
    if (tileAt(blueprint, floor, x + dx, y + dy) === T.DOOR) return true;
  }
  return false;
}

function aiIsStairsAdjacent(floor, x, y) {
  for (const [dx, dy] of AI_DIRS) {
    const t = tileAt(blueprint, floor, x + dx, y + dy);
    if (t === T.STAIRS_UP || t === T.STAIRS_DOWN) return true;
  }
  return false;
}

function aiInSpawnRoom(floor, x, y) {
  if (floor !== 0) return false;
  return x > 4 && x < 8 && y > 4 && y < ROWS - 1;
}

function aiNearSpawnExit(floor, x, y) {
  if (floor !== 0) return false;
  const sp = getSpawn();
  const man = Math.abs(x - sp.x) + Math.abs(y - sp.y);
  if (aiInSpawnRoom(floor, x, y) && aiIsDoorAdjacent(floor, x, y)) return true;
  if (man >= 1 && man <= 3) return true;
  if (aiIsDoorAdjacent(floor, x, y) && man <= 6) return true;
  return false;
}

/**
 * Tiny tie-breaker only (0–1). Door/spawn cells must never block leaving a room.
 * Triggered = 0 (safe). Do not use as a hard filter on goals.
 */
function aiCautionCost(ex, floor, x, y) {
  if (aiIsCellTriggered(ex, floor, x, y)) return 0; // spent trap — safe
  const visited = ex.visited;
  const key = `${floor},${x},${y}`;
  if (visited && visited.has(key)) return 0;
  // Soft preference only — progress over caution
  if (aiIsDoorAdjacent(floor, x, y) || aiNearSpawnExit(floor, x, y)) return 1;
  return 0;
}

function aiTakeStairsIfNeeded(ex, targetFloor) {
  // Same rule as the player: floors change only by stepping ONTO a stairs tile
  // (tryMove). If COM is already standing on the stairs it needs, it first steps
  // off (one normal move); the planner then walks back on next step.
  if (targetFloor == null || targetFloor === ex.floor) return false;
  const here = tileAt(blueprint, ex.floor, ex.x, ex.y);
  const onUp = targetFloor > ex.floor && here === T.STAIRS_UP && ex.floor < FLOORS - 1;
  const onDown = targetFloor < ex.floor && here === T.STAIRS_DOWN && ex.floor > 0;
  if (!onUp && !onDown) return false;
  const opts = aiNeighbors(ex.floor, ex.x, ex.y)
    .map((n) => {
      let s = Math.random() * 0.2;
      if (aiIsCellTriggered(ex, ex.floor, n.x, n.y)) s -= 1; // known safe
      else if (ex.visited && ex.visited.has(`${ex.floor},${n.x},${n.y}`)) s -= 0.6;
      const t = tileAt(blueprint, ex.floor, n.x, n.y);
      if (t === T.STAIRS_UP || t === T.STAIRS_DOWN) s += 5;
      return { n, s };
    })
    .sort((a, b) => a.s - b.s);
  for (const { n } of opts) {
    if (aiApplyStep(ex, { dx: n.dx, dy: n.dy })) return true;
  }
  return false;
}


/**
 * After COM triggers a trap: mark nearby caution for this match only.
 * Adjacent cells + other door-adjacent cells on same floor.
 * Does not read live untriggered traps — hit location only.
 */
function aiBoostDangerAround(ex, floor, x, y) {
  if (!ex) return;
  if (!ex.memory) {
    ex.memory = { stuck: 0, phase: 0, lastDx: 0, lastDy: 0, recent: [], escapeGoal: null, dangerHeat: {}, trapsHit: 0 };
  }
  if (!ex.memory.dangerHeat) ex.memory.dangerHeat = {};
  const bump = (f, cx, cy, amt) => {
    if (!isWalkable(tileAt(blueprint, f, cx, cy))) return;
    if (aiIsCellTriggered(ex, f, cx, cy)) return;
    const k = `${f},${cx},${cy}`;
    ex.memory.dangerHeat[k] = Math.min(0.42, (ex.memory.dangerHeat[k] || 0) + amt);
  };
  for (const [dx, dy] of AI_DIRS) {
    bump(floor, x + dx, y + dy, 0.24);
  }
  // Mild bias on other door-adjacent walkables (common trap spots) — capped lightly
  for (let yy = 0; yy < ROWS; yy++) {
    for (let xx = 0; xx < COLS; xx++) {
      if (xx === x && yy === y) continue;
      if (!aiIsDoorAdjacent(floor, xx, yy)) continue;
      bump(floor, xx, yy, 0.1);
    }
  }
  ex.memory.trapsHit = (ex.memory.trapsHit || 0) + 1;
}

function aiStep(ex) {
  if (!ex.visited) ex.visited = new Set();
  if (!ex.memory) {
    ex.memory = { stuck: 0, phase: 0, lastDx: 0, lastDy: 0, recent: [], escapeGoal: null, dangerHeat: {}, trapsHit: 0 };
  }
  if (!ex.memory.dangerHeat) ex.memory.dangerHeat = {};
  ex.memory.phase = (ex.memory.phase || 0) + 1;
  const key = `${ex.floor},${ex.x},${ex.y}`;
  ex.visited.add(key);

  const lastDx = ex.memory.lastDx;
  const lastDy = ex.memory.lastDy;

  // Small randomness so play isn't perfectly deterministic (a human misstep): 6% at 敵Lv1 → 3.5% at
  // Lv50 → 1% at Lv100 (never zero — still a person-like slip now and then)
  const easeNow = aiEase(ex);
  // Easy levels add the human slip where people actually slip: at a fork (takes a wrong-looking way),
  // not random jitter in a corridor.
  const atFork = easeNow > 0 && aiForwardOptions(ex).length >= 2;
  if (Math.random() < 0.06 - 0.05 * aiSkillT(ex) + (atFork ? FORK_MISS * easeNow : 0)) {
    const shuffled = AI_DIRS.slice().sort(() => Math.random() - 0.5);
    for (const [dx, dy] of shuffled) {
      if (lastDx === -dx && lastDy === -dy && Math.random() < (easeNow > 0 ? 1 : 0.7)) continue; // easy levels: never ping-pong
      if (aiApplyStep(ex, { dx, dy })) return true;
    }
  }

  // Easy levels: now and then wander off toward a random unexplored spot for a few steps (less efficient search)
  if (easeNow > 0) {
    const mm = ex.memory;
    if (!mm.detour && Math.random() < DETOUR_P * easeNow) {
      const un = aiFloorUnvisited(ex.floor, ex.visited);
      if (un.length) { const g = un[(Math.random() * un.length) | 0]; mm.detour = { x: g.x, y: g.y, left: 5 + ((Math.random() * 7) | 0) }; }
    }
    if (mm.detour) {
      const d = mm.detour;
      if (--d.left < 0 || (ex.x === d.x && ex.y === d.y)) mm.detour = null;
      else {
        const st = aiBfsNextStep(ex, ex.floor, ex.x, ex.y, (x, y) => x === d.x && y === d.y, lastDx, lastDy);
        if (aiApplyStep(ex, st)) return true;
        mm.detour = null;
      }
    }
  }

  // Anti-stuck: force path toward a random unvisited cell (any floor) via stairs
  if (aiIsStuck(ex)) {
    ex.memory.stuck = (ex.memory.stuck || 0) + 1;
    const allUnvis = [];
    for (let f = 0; f < FLOORS; f++) {
      for (const c of aiFloorUnvisited(f, ex.visited)) {
        allUnvis.push({ floor: f, x: c.x, y: c.y });
      }
    }
    if (allUnvis.length) {
      const goal = allUnvis[(Math.random() * allUnvis.length) | 0];
      ex.memory.escapeGoal = goal;
      if (aiTakeStairsIfNeeded(ex, goal.floor)) return true;
      const step = aiPlanToward(ex, goal, lastDx, lastDy);
      if (aiApplyStep(ex, step)) return true;
    }
  }

  // 0) Hunch: first check where your chest was in earlier matches (revealed at match end),
  //    like a human would. Decided once per match; dropped once the spot has been visited.
  if (S.mode === 'com' && ex === S.foe) {
    if (ex.memory.chestHunch === undefined) ex.memory.chestHunch = aiPickChestHunch(ex);
    const h = ex.memory.chestHunch;
    if (h && ex.visited.has(`${h.floor},${h.x},${h.y}`)) ex.memory.chestHunch = null;
    else if (h && (ex.memory.hunchSteps = (ex.memory.hunchSteps || 0) + 1) < 90) {
      if (aiTakeStairsIfNeeded(ex, h.floor)) return true;
      const step = aiPlanToward(ex, h, lastDx, lastDy);
      if (aiApplyStep(ex, step)) return true;
      ex.memory.chestHunch = null;
    }
  }

  // 0b) Floor hunch (higher 敵Lv only): if your chests were revealed mostly on one upper floor in
  //     earlier matches, climb there first like an experienced human would. Uses only revealed
  //     chest spots (chestHeat). Chance 0 at 敵Lv1 → 70% at Lv100; decided once per match.
  if (S.mode === 'com' && ex === S.foe && !ex.memory.chestHunch) {
    if (ex.memory.floorHunch === undefined) ex.memory.floorHunch = aiPickFloorHunch(ex);
    const fh = ex.memory.floorHunch;
    if (fh != null && ex.floor < fh && (ex.memory.floorHunchSteps = (ex.memory.floorHunchSteps || 0) + 1) < 70) {
      if (aiTakeStairsIfNeeded(ex, fh)) return true;
      const step = aiPlanToward(ex, { floor: fh, x: 0, y: 0 }, lastDx, lastDy);
      if (aiApplyStep(ex, step)) return true;
      ex.memory.floorHunch = null;
    } else if (fh != null) {
      ex.memory.floorHunch = null;
    }
  }

  // 1) Clear current floor: BFS to nearest unvisited (progress over caution)
  // Prefer leaving spawn / expanding other rooms — do NOT filter door-adjacent goals.
  const unvisHere = aiFloorUnvisited(ex.floor, ex.visited);
  if (unvisHere.length) {
    const phase = ex.memory.phase || 0;
    const inSpawn = aiInSpawnRoom(ex.floor, ex.x, ex.y);
    const outsideSpawn = unvisHere.filter((c) => !aiInSpawnRoom(ex.floor, c.x, c.y));
    const spawnUnvis = unvisHere.filter((c) => aiInSpawnRoom(ex.floor, c.x, c.y));
    // Few spawn cells left unvisited → treat as ready to leave
    const spawnMostlyDone = spawnUnvis.length <= 3;

    let goalPool = unvisHere;
    // Leave spawn early (~12+ steps) or when spawn walkables are mostly visited
    if (inSpawn && (phase >= 12 || spawnMostlyDone) && outsideSpawn.length) {
      goalPool = outsideSpawn;
    } else if (!inSpawn && outsideSpawn.length) {
      // Room expansion: prefer unvisited outside spawn over clearing spawn leftovers
      goalPool = outsideSpawn;
    }

    const goalSet = new Set(goalPool.map((c) => `${c.x},${c.y}`));
    let step = aiBfsNextStep(
      ex, ex.floor, ex.x, ex.y,
      (x, y) => goalSet.has(`${x},${y}`),
      lastDx, lastDy
    );
    // Fallback to any unvisited on this floor if preferred pool is unreachable
    if (!step && goalPool !== unvisHere) {
      const allSet = new Set(unvisHere.map((c) => `${c.x},${c.y}`));
      step = aiBfsNextStep(
        ex, ex.floor, ex.x, ex.y,
        (x, y) => allSet.has(`${x},${y}`),
        lastDx, lastDy
      );
    }
    if (aiApplyStep(ex, step)) return true;
  }

  // 2) Floor fully explored (or BFS failed): go UP only if a higher floor still has
  //    unexplored tiles (otherwise 2F↔3F ping-pong when only 1F is left).
  let upperHasUnvis = false;
  for (let f = ex.floor + 1; f < FLOORS; f++) {
    if (aiFloorUnvisited(f, ex.visited).length) { upperHasUnvis = true; break; }
  }
  if (ex.floor < FLOORS - 1 && upperHasUnvis) {
    if (aiTakeStairsIfNeeded(ex, ex.floor + 1)) return true;
    const up = aiFindTile(ex.floor, T.STAIRS_UP);
    if (up) {
      const step = aiBfsNextStep(
        ex, ex.floor, ex.x, ex.y,
        (x, y) => x === up.x && y === up.y,
        lastDx, lastDy
      );
      if (aiApplyStep(ex, step)) return true;
    }
  }

  // 3) Top floor done (or can't go up): check lower floors for unvisited, path to stairs DOWN
  let lowerHasUnvis = false;
  for (let f = 0; f < ex.floor; f++) {
    if (aiFloorUnvisited(f, ex.visited).length) { lowerHasUnvis = true; break; }
  }
  // Also recheck any other floor with unvisited (e.g. skipped via pit)
  let anyOtherUnvis = lowerHasUnvis;
  if (!anyOtherUnvis) {
    for (let f = 0; f < FLOORS; f++) {
      if (f === ex.floor) continue;
      if (aiFloorUnvisited(f, ex.visited).length) { anyOtherUnvis = true; break; }
    }
  }
  if (lowerHasUnvis && ex.floor > 0) {
    if (aiTakeStairsIfNeeded(ex, ex.floor - 1)) return true;
    const down = aiFindTile(ex.floor, T.STAIRS_DOWN);
    if (down) {
      const step = aiBfsNextStep(
        ex, ex.floor, ex.x, ex.y,
        (x, y) => x === down.x && y === down.y,
        lastDx, lastDy
      );
      if (aiApplyStep(ex, step)) return true;
    }
  }

  // 4) Everything explored: wander toward less-recent / stairs to recheck
  const stepWander = aiWanderStep(ex, lastDx, lastDy);
  if (aiApplyStep(ex, stepWander)) return true;

  ex.memory.stuck = (ex.memory.stuck || 0) + 1;
  for (const [dx, dy] of AI_DIRS.slice().sort(() => Math.random() - 0.5)) {
    if (aiApplyStep(ex, { dx, dy })) return true;
  }
  return false;
}

/** Past chest spot COM saw revealed (strongest memory), chance grows with memory level. */
function aiPickChestHunch(ex) {
  const heat = (S._comMemory && S._comMemory.chestHeat) || {};
  let best = null;
  let bestN = 0;
  for (const [k, n] of Object.entries(heat)) {
    if (n > bestN || (n === bestN && Math.random() < 0.5)) {
      const [floor, x, y] = k.split(',').map(Number);
      if (!isPlaceable(blueprint, floor, x, y)) continue;
      best = { floor, x, y };
      bestN = n;
    }
  }
  if (!best) return null;
  const lvT = aiLvT(ex);
  // Forgets the hunch less at high 敵Lv (max 95%)
  return Math.random() < Math.min(0.95, 0.3 + lvT * 0.5 + aiSkillT(ex) * 0.15) ? best : null;
}

/** Upper floor where most of your revealed chests were (needs ≥2 reveals, ≥60% share). */
function aiPickFloorHunch(ex) {
  const sk = aiSkillT(ex);
  if (sk <= 0) return null;
  const heat = (S._comMemory && S._comMemory.chestHeat) || {};
  const perFloor = new Array(FLOORS).fill(0);
  let total = 0;
  for (const [k, n] of Object.entries(heat)) {
    const f = Number(k.split(',')[0]);
    if (f >= 0 && f < FLOORS) { perFloor[f] += n; total += n; }
  }
  if (total < 2) return null;
  let best = 0;
  for (let f = 1; f < FLOORS; f++) if (perFloor[f] > perFloor[best]) best = f;
  if (best === 0 || perFloor[best] / total < 0.6) return null;
  return Math.random() < 0.7 * sk + 0.2 * sk * sk ? best : null; // 0 → ~40% (Lv50) → 90% (Lv100)
}

/** Plan a step toward a multi-floor goal (uses stairs). */
function aiPlanToward(ex, goal, lastDx, lastDy) {
  if (!goal) return null;
  if (goal.floor === ex.floor) {
    return aiBfsNextStep(
      ex, ex.floor, ex.x, ex.y,
      (x, y) => x === goal.x && y === goal.y,
      lastDx, lastDy
    );
  }
  if (goal.floor > ex.floor) {
    const up = aiFindTile(ex.floor, T.STAIRS_UP);
    if (!up) return null;
    if (ex.x === up.x && ex.y === up.y) {
      // Will be handled by caller via tryMove — return a dummy that steps onto stairs
      // by moving to a neighbor then... actually return null and let stairs special-case.
      return null;
    }
    return aiBfsNextStep(
      ex, ex.floor, ex.x, ex.y,
      (x, y) => x === up.x && y === up.y,
      lastDx, lastDy
    );
  }
  const down = aiFindTile(ex.floor, T.STAIRS_DOWN);
  if (!down) return null;
  if (ex.x === down.x && ex.y === down.y) return null;
  return aiBfsNextStep(
    ex, ex.floor, ex.x, ex.y,
    (x, y) => x === down.x && y === down.y,
    lastDx, lastDy
  );
}

function aiWanderStep(ex, lastDx, lastDy) {
  // Prefer less-recent cells; soft-avoid unknown door/spawn danger; triggered = fine
  let best = null;
  let bestS = -1e9;
  const neighbors = aiNeighbors(ex.floor, ex.x, ex.y);
  for (const n of neighbors) {
    const skW = aiSkillT(ex);
    let s = Math.random() * (2 - skW * 1.2); // less aimless wandering at high 敵Lv
    const t = tileAt(blueprint, ex.floor, n.x, n.y);
    if (t === T.STAIRS_UP || t === T.STAIRS_DOWN) s += 0.5;
    const nk = `${ex.floor},${n.x},${n.y}`;
    if (!ex.visited.has(nk)) s += 10;
    if (aiIsCellTriggered(ex, ex.floor, n.x, n.y)) {
      const lvT2 = aiLvT(ex);
      s += 8 + Math.min(4, aiTriggeredCount(ex) * 0.4) + lvT2 * 3; // safer highways at higher Lv
    } else {
      s -= aiCautionCost(ex, ex.floor, n.x, n.y);
      const dh = (ex.memory.dangerHeat && ex.memory.dangerHeat[nk]) || 0;
      s -= dh * 4 * (1 + skW);
      {
        const lvT = aiLvT(ex);
        const past = trapHeatAt(ex.floor, n.x, n.y);
        if (past > 0 && !ex.visited.has(nk)) {
          const pen = Math.min((2.5 + lvT * 2.2) * COM_RECALL_GAIN, past * (0.35 + lvT * 0.25) * COM_RECALL_GAIN);
          s -= neighbors.length <= 2 ? pen * 0.35 : pen;
        } else if (!ex.visited.has(nk)) {
          s += Math.min(1.5 + lvT, safeHeatAt(ex.floor, n.x, n.y) * 0.3);
        }
      }
    }
    // If only one neighbor (dead end / corridor), don't let caution block
    if (neighbors.length <= 1) s += 5;
    if (lastDx === -n.dx && lastDy === -n.dy) s -= 3;
    const recent = ex.memory.recent || [];
    const hits = recent.filter((k) => k === nk).length;
    s -= hits * 2;
    if (s > bestS) { bestS = s; best = { dx: n.dx, dy: n.dy }; }
  }
  return best;
}

/* ---------- Setup placement ---------- */
function placeAt(floor, x, y) {
  if (S.ingameTipOpen) return;
  const house = S.setupWhich === 'mine' ? S.myHouse : S.theirHouse;
  if (!isPlaceable(blueprint, floor, x, y)) {
    setStatus($('setup-status'), '床のマスにだけ置けます（壁・ドア・階段は不可）', 'warn');
    return;
  }

  if (S.setupTool === 'erase') {
    if (house.chest && house.chest.floor === floor && house.chest.x === x && house.chest.y === y) {
      house.chest = null;
    }
    house.traps = house.traps.filter((t) => !(t.floor === floor && t.x === x && t.y === y));
    // Allow「仕掛け完了」again after re-filling chest + all traps
    if (!isSetupFullyPlaced(house)) {
      S._celebratedSetup = false;
      clearTimeout(S._setupDoneTimer);
      const banner = $('setup-done-banner');
      if (banner) banner.classList.remove('show', 'fade-out', 'hidden');
    }
    updateSetupHud();
    drawSetup();
    setStatus($('setup-status'), '消去しました', 'ok');
    return;
  }

  const occChest = house.chest && house.chest.floor === floor && house.chest.x === x && house.chest.y === y;
  const occTrap = house.traps.some((t) => t.floor === floor && t.x === x && t.y === y);
  if (occChest || occTrap) {
    setStatus($('setup-status'), 'そのマスにはすでに置いてあります', 'warn');
    return;
  }

  if (S.setupTool === 'chest') {
    house.chest = { floor, x, y };
    setStatus($('setup-status'), '宝箱を配置しました', 'ok');
    sfx('place');
    updateSetupHud();
    drawSetup();
    if (house.traps.length < MAX_TRAPS) enqueueTip('setup-chest');
    maybeCelebrateSetupComplete(house);
    return;
  }
  if (isTrapTool(S.setupTool)) {
    if (house.traps.length >= MAX_TRAPS) {
      setStatus($('setup-status'), `罠は最大${MAX_TRAPS}個まで`, 'warn');
      return;
    }
    const kind = S.setupTool === 'trap-pit' ? TRAP_PIT : TRAP_BOMB;
    house.traps.push({ floor, x, y, kind });
    const trapsFull = house.traps.length >= MAX_TRAPS;
    setStatus(
      $('setup-status'),
      trapsFull
        ? (house.chest
          ? `罠 ${MAX_TRAPS}/${MAX_TRAPS} — 罠は揃いました`
          : `罠 ${MAX_TRAPS}/${MAX_TRAPS} — 次は宝箱を配置`)
        : (kind === TRAP_PIT ? '落とし穴を配置しました' : '爆弾を配置しました'),
      'ok'
    );
    sfx('place');
    updateSetupHud();
    drawSetup();
    maybeCelebrateSetupComplete(house);
    return;
  }
  setStatus($('setup-status'), '上のボタンで宝箱か罠を選んでから床をタップ', 'warn');
}

function updateSetupHud() {
  const house = S.setupWhich === 'mine' ? S.myHouse : S.theirHouse;
  const chestOk = house.chest ? '✓' : '—';
  $('setup-chest-count').textContent = chestOk;
  $('setup-trap-count').textContent = `${house.traps.length}/${MAX_TRAPS}`;
  let title = 'あなたの家を設計';
  if (S.mode === 'com') title = 'COM対戦 — あなたの家を設計';
  else if (S.mode === 'local') {
    title = S.setupWhich === 'mine' ? '① あなたの家を設計' : '② 練習用・相手の家を設計';
  }
  $('setup-title').textContent = title;
  document.querySelectorAll('.floor-tab').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.floor) === S.setupFloor);
  });
  document.querySelectorAll('.tool-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === S.setupTool);
  });
  const readyBtn = $('btn-ready');
  if (readyBtn) {
    const ok = !!(house.chest && house.traps.length >= MAX_TRAPS);
    readyBtn.disabled = !ok;
    readyBtn.textContent = ok ? '準備完了' : `準備完了（罠 ${house.traps.length}/${MAX_TRAPS}）`;
  }
}

function drawSetup() {
  const c = $('setup-canvas');
  if (!c) return;
  const ctx = layoutCanvas(c);
  const { w, h } = cssSize(c);
  const cs = cellSizeFor(c);
  const ox = Math.floor((w - COLS * cs) / 2);
  const oy = Math.floor((h - ROWS * cs) / 2);
  const house = S.setupWhich === 'mine' ? S.myHouse : S.theirHouse;
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);
  const skinId = S.setupWhich === 'mine' ? playerSkinId() : 'basic';
  drawHouse(ctx, blueprint, house, S.setupFloor, {
    showChest: true,
    showTraps: true,
    triggeredTraps: new Set(),
    ox, oy, cellSize: cs,
    skinId,
  });
  c._map = { ox, oy, cs, w, h };
}

function setupCanvasTap(e) {
  const c = $('setup-canvas');
  if (!c) return;
  if (!c._map || !c._map.cs) drawSetup();
  if (!c._map || !c._map.cs) return;
  const rect = c.getBoundingClientRect();
  const t = (e.changedTouches && e.changedTouches[0])
    || (e.touches && e.touches[0])
    || e;
  if (!t || t.clientX == null) return;
  const mx = t.clientX - rect.left;
  const my = t.clientY - rect.top;
  const { ox, oy, cs } = c._map;
  const x = Math.floor((mx - ox) / cs);
  const y = Math.floor((my - oy) / cs);
  if (x >= 0 && y >= 0 && x < COLS && y < ROWS) {
    placeAt(S.setupFloor, x, y);
  } else {
    setStatus($('setup-status'), 'マップのマスをタップしてください', 'warn');
  }
}

/* ---------- Match rendering (visibility rules) ----------
 * Top (opponent in YOUR house): show YOUR chest + ALL armed traps (incl. pits).
 * Bottom (you in THEIR house): never show untriggered chest/traps;
 *   only triggered traps (spent hole/mark). Chest only after found/end.
 */
/** Each board frame starts from the same canvas state (save/restore), so nothing left over from the
 *  previous frame (text align, line width, alpha…) changes the next one — live and replay draw identically. */
let drawClock = null; // one clock value per drawn frame (live: tick time / replay: recorded time)
const drawNowMs = () => (drawClock != null ? drawClock : performance.now());
function redrawMatchView(ctx, canvas, explorer, houseShown, showSecrets, triggered, isOpponentView, frameNow) {
  drawClock = frameNow != null ? frameNow : performance.now();
  ctx.save();
  try { redrawMatchViewInner(ctx, canvas, explorer, houseShown, showSecrets, triggered, isOpponentView); }
  finally { ctx.restore(); drawClock = null; }
}
function redrawMatchViewInner(ctx, canvas, explorer, houseShown, showSecrets, triggered, isOpponentView) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  ctx.fillStyle = isOpponentView ? '#1a1020' : '#101820';
  ctx.fillRect(0, 0, w, h);

  const focus = S.slowMoFocus;
  const thisFocus = (isOpponentView && focus === 'top') || (!isOpponentView && focus === 'bot');
  const hero = heroFocusActive(isOpponentView);

  const cs = cellSizeFor(canvas);
  const ox = Math.floor((w - COLS * cs) / 2);
  const oy = Math.floor((h - ROWS * cs) / 2) + 6;

  // Camera: zoom toward hero cell (or soft center zoom in slow-mo)
  let zoomed = false;
  if (hero || (S.slowMo && thisFocus)) {
    const fx = hero ? hero.x : explorer.x;
    const fy = hero ? hero.y : explorer.y;
    const cx = ox + (fx + 0.5) * cs;
    const cy = oy + (fy + 0.5) * cs;
    const pulse = Math.sin((S.slowMoPulse || drawNowMs() * 0.01) * 0.01);
    const lethal = !!(hero && (hero.lethal || (S.ended && (S.endReason === 'hp_me' || S.endReason === 'hp_foe'))));
    const zoom = hero
      ? (lethal ? 1.85 + 0.14 * pulse : 1.55 + 0.12 * pulse)
      : 1.1 + 0.05 * pulse;
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-cx, -cy);
    zoomed = true;
  }

  const drawFloor = hero ? hero.floor : explorer.floor;

  // Base tiles only — never leak secrets via drawHouse items
  // Top (opponent in my house) uses player cosmetic skin; bottom stays basic
  const skinId = isOpponentView ? (S._rpSkin || playerSkinId()) : 'basic';
  drawHouse(ctx, blueprint, null, drawFloor, {
    showChest: false,
    showTraps: false,
    ox, oy, cellSize: cs,
    skinId,
  });

  const skipX = hero ? hero.x : -1;
  const skipY = hero ? hero.y : -1;
  const skipFloor = hero ? hero.floor : -1;

  if (houseShown) {
    if (showSecrets) {
      drawHouseItems(ctx, houseShown, drawFloor, triggered, true, true, ox, oy, cs, skipX, skipY, skipFloor);
    } else {
      const showChest = !!(explorer.foundChest || S.revealSecrets || (hero && hero.kind === 'chest'));
      drawHouseItems(ctx, houseShown, drawFloor, triggered, false, showChest, ox, oy, cs, skipX, skipY, skipFloor);
    }
  }

  // Strong red alarm while explorer is inside the chest room
  // Player view (bottom): never show chest-room alarm
  const alarmOn = !!(isOpponentView && S.chestAlarm && S.chestAlarm.top);
  const alarmChest = isOpponentView ? (S.myHouse && S.myHouse.chest) : null;
  if (alarmOn && alarmChest) {
    const cycle = 900;
    const phase = (S.time % cycle) / cycle;
    const wave = 0.5 + 0.5 * Math.sin(phase * Math.PI * 2);
    // Panel-wide red flash (css pixel space — ctx already setTransform to dpr)
    const cssW = canvas.clientWidth || 300;
    const cssH = canvas.clientHeight || 200;
    ctx.fillStyle = `rgba(160, 0, 18, ${0.18 + 0.32 * wave})`;
    ctx.fillRect(0, 0, cssW, cssH);
    if (alarmChest.floor === drawFloor) {
      const cells = roomCells(alarmChest.floor, alarmChest.x, alarmChest.y);
      ctx.fillStyle = `rgba(255, 16, 36, ${0.4 + 0.5 * wave})`;
      for (const cell of cells) {
        ctx.fillRect(ox + cell.x * cs, oy + cell.y * cs, cs, cs);
      }
      ctx.strokeStyle = `rgba(255, 230, 90, ${0.65 + 0.35 * wave})`;
      ctx.lineWidth = Math.max(2, cs * 0.14);
      for (const cell of cells) {
        ctx.strokeRect(ox + cell.x * cs + 1, oy + cell.y * cs + 1, cs - 2, cs - 2);
      }
    }
    // Big floating warning (always, even if other floor — still screams alarm)
    const label = '⚠ 宝箱アラーム！';
    ctx.save();
    const fs = Math.max(18, Math.floor((canvas.clientWidth || 300) * 0.07));
    ctx.font = `900 ${fs}px "Hiragino Sans", "Noto Sans JP", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lx = (canvas.clientWidth || 300) / 2;
    const ly = Math.max(28, fs * 1.2);
    const tw = ctx.measureText(label).width + 28;
    const th = fs * 1.5;
    ctx.fillStyle = `rgba(40, 0, 0, ${0.7 + 0.2 * wave})`;
    ctx.strokeStyle = `rgba(255, 60, 60, ${0.7 + 0.3 * wave})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(lx - tw / 2, ly - th / 2, tw, th, 10);
    else ctx.rect(lx - tw / 2, ly - th / 2, tw, th);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = `rgb(255, ${Math.floor(120 + 100 * wave)}, 60)`;
    ctx.strokeStyle = '#200000';
    ctx.lineWidth = 4;
    ctx.strokeText(label, lx, ly);
    ctx.fillText(label, lx, ly);
    ctx.restore();
  }

  const color = isOpponentView ? COLORS.player2 : COLORS.player1;
  const pulse = S.time * 0.008;
  // While the DOM fall/landing figure is shown, don't draw the board piece (no duplicate)
  const pieceHidden = drawNowMs() < ((S._fallHide && S._fallHide[isOpponentView ? 'top' : 'bot']) || 0);

  if (hero) {
    // Giant character + chest/trap at the hit cell
    const hx = ox + hero.x * cs + cs / 2;
    const hy = oy + hero.y * cs + cs / 2;
    const lethal = !!(hero.lethal || (S.ended && (S.endReason === 'hp_me' || S.endReason === 'hp_foe')));
    const base = lethal ? 2.85 : 2.25;
    const big = base + 0.15 * Math.sin((S.slowMoPulse || drawNowMs() * 0.01) * 0.012);
    ctx.save();
    ctx.translate(hx, hy);
    ctx.scale(big, big);
    // Soft glow behind
    ctx.fillStyle = hero.kind === 'chest' ? 'rgba(255, 210, 80, 0.35)' : 'rgba(255, 60, 60, 0.3)';
    ctx.beginPath();
    ctx.arc(0, 0, cs * 0.7, 0, Math.PI * 2);
    ctx.fill();
    if (hero.kind === 'chest') {
      drawChestSprite(ctx, -cs / 2, -cs / 2, cs);
    } else if (hero.kind !== 'land') {
      const tr = { floor: hero.floor, x: hero.x, y: hero.y, kind: hero.trapKind || TRAP_BOMB };
      drawTrapSprite(ctx, tr, true, -cs / 2, -cs / 2, cs);
    }
    // Character slightly above the object
    if (!pieceHidden) drawPlayer(ctx, 0, 0, color, -cs / 2, -cs / 2 - cs * 0.08, cs, pulse);
    ctx.restore();
  } else if (!pieceHidden) {
    drawPlayer(ctx, explorer.x, explorer.y, color, ox, oy, cs, pulse);
  }

  if (zoomed) ctx.restore();

  // HUD in screen space
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(0, 0, w, 30);
  ctx.fillStyle = '#ffe8a3';
  ctx.font = 'bold 12px "Hiragino Sans", "Noto Sans JP", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const title = isOpponentView ? '▲ 相手があなたの家を探索中' : '▼ あなたが相手の家を探索中';
  ctx.fillText(title, 8, 15);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#fff';
  ctx.fillText(floorLabel(drawFloor), w - 8, 15);

  for (const f of S.fx) {
    if (f.view !== (isOpponentView ? 'top' : 'bot')) continue;
    const alpha = Math.max(0, 1 - f.age / f.life);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = f.color;
    ctx.font = `bold ${18 + f.age * 0.04}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(f.text, w / 2, Math.max(50, h * 0.4 - f.age * 0.05));
    ctx.globalAlpha = 1;
  }

  if (hero || (S.slowMo && thisFocus)) {
    ctx.strokeStyle = 'rgba(255, 224, 138, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.38, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 200, 80, 0.08)';
    ctx.fillRect(0, 0, w, h);
  }
}

function drawHouseItems(ctx, houseData, floor, triggered, showAllTraps, showChest, ox, oy, cs, skipX = -1, skipY = -1, skipFloor = -1) {
  for (const raw of houseData.traps) {
    const tr = normalizeTrap(raw);
    if (!tr || tr.floor !== floor) continue;
    if (tr.floor === skipFloor && tr.x === skipX && tr.y === skipY) continue;
    const key = `${tr.floor},${tr.x},${tr.y}`;
    const isTrig = triggered.has(key);
    if (!showAllTraps && !isTrig) continue;
    drawTrapSprite(ctx, tr, isTrig, ox + tr.x * cs, oy + tr.y * cs, cs);
  }
  if (showChest && houseData.chest && houseData.chest.floor === floor) {
    const c = houseData.chest;
    if (!(c.floor === skipFloor && c.x === skipX && c.y === skipY)) {
      drawChestSprite(ctx, ox + c.x * cs, oy + c.y * cs, cs);
    }
  }
}

function addFx(view, text, color, life = 1000) {
  S.fx.push({ view, text, color, age: 0, life });
}

/**
 * Dramatic enlarge of character + chest/trap at the hit cell.
 * @param {{view:'top'|'bot', kind:'chest'|'trap', x:number, y:number, floor:number, trapKind?:string, ms?:number, px?:number, py?:number}} opts
 */
function startHeroFocus(opts) {
  const ms = opts.ms == null ? 1600 : opts.ms;
  S.heroFocus = {
    view: opts.view,
    kind: opts.kind,
    x: opts.x,
    y: opts.y,
    floor: opts.floor,
    trapKind: opts.trapKind || TRAP_BOMB,
    px: opts.px != null ? opts.px : opts.x,
    py: opts.py != null ? opts.py : opts.y,
    lethal: !!opts.lethal,
    until: performance.now() + ms,
  };
}

function heroFocusActive(isOpponentView) {
  const h = S.heroFocus;
  if (!h || drawNowMs() >= h.until) return null;
  const view = isOpponentView ? 'top' : 'bot';
  return h.view === view ? h : null;
}

function updateHpBars() {
  $('hp-top').innerHTML = heartsHtml(S.foeHp, MAX_HP);
  $('hp-bot').innerHTML = heartsHtml(S.myHp, MAX_HP);
}

/**
 * @param {'me'|'foe'} winner
 * @param {'chest_me'|'chest_foe'|'hp_me'|'hp_foe'|string} reason
 */
function climaxEventTitle(reason) {
  switch (reason) {
    case 'chest_me': return '宝箱ゲット！';
    case 'chest_foe': return '宝箱を取られた！';
    case 'hp_foe': return '罠で撃破！';
    case 'hp_me': return '体力ゼロ！';
    default: return '対戦終了';
  }
}

function showClimaxBanner(iWon, reasonText, eventTitle, bannerIcon) {
  const banner = $('end-banner');
  if (!banner) return;
  banner.classList.remove('fade-out');
  banner.classList.add('show', iWon ? 'win' : 'lose');
  const chip = $('end-banner-chip');
  if (chip) chip.textContent = iWon ? 'あなたの勝ち' : 'あなたの負け';
  $('end-banner-icon').textContent = bannerIcon;
  const ev = $('end-banner-event');
  if (ev) ev.textContent = eventTitle;
  $('end-banner-text').textContent = iWon ? '勝ち！' : '負け…';
  $('end-banner-detail').textContent = reasonText;
}

function endGame(winner, reason) {
  if (S.ended) return;
  S.ended = true;
  // 対人戦 bc: +1 once per COMPLETED online match (win/lose), host only
  if (S._pvpBcPending && S.mode === 'online-host') { S._pvpBcPending = false; hitBattleCountOnly('pvp'); }
  S._pvpBcPending = false;
  S.winner = winner;
  S.endReason = reason || '';
  S.revealSecrets = true;
  S.holdDir = null;

  finalizeComMatchMemory();

  const iWon = winner === 'me';
  // COM matches only: win/loss record → next enemy level (PvP never counted, never shown)
  S._enemyLvChange = S.mode === 'com' ? recordComResult(iWon) : null;
  if (S.mode === 'com') {
    searchClockPause();
    const searchMs = searchClockMs();
    S._lastSearchMs = searchMs;
    // Only ランカーレベル counts for the 3連勝 ranking (普通レベル never touches the streak / ranking)
    if (comTier() === 'strong') {
      S._rankLocal = applyComResult(iWon, searchMs);
      refreshStreakUi();
      const startP = S._rankStart;
      S._rankStart = null;
      (async () => {
        try { if (startP) await startP; } catch (_) {}
        try { S._rankServer = await submitComResult(iWon, searchMs); }
        catch (_) { S._rankServer = { ok: false }; }
        const ov = document.getElementById('result-overlay');
        if (ov && ov.classList.contains('show')) {
          paintResultRank({
            searchMs,
            windowMs: S._rankLocal && S._rankLocal.windowMs,
            isPb: S._rankLocal && S._rankLocal.isPb,
            prevBestMs: S._rankLocal && S._rankLocal.prevBestMs,
            server: S._rankServer,
          }, { won: iWon, com: true });
        }
      })();
    } else {
      S._rankStart = null;
    }
  }
  refreshEnemyLvUi();
  // Remaining life → points only on win
  awardMatchPointsFromHp(iWon);
  const reasonText = endReasonLabel(reason, iWon);
  const eventTitle = climaxEventTitle(reason);
  const bannerIcon = reasonIcon(reason);
  const flashBot = reason === 'chest_me' || reason === 'hp_me';
  const focusView = flashBot ? 'bot' : 'top';
  const isLethalTrap = reason === 'hp_me' || reason === 'hp_foe';

  const banner = $('end-banner');
  const overlay = $('result-overlay');
  if (overlay) overlay.classList.remove('show', 'win', 'lose');
  if (banner) banner.classList.remove('show', 'fade-out', 'win', 'lose');

  // Last-life trap death: keep hero focus alive + stronger slow-mo BEFORE the card
  if (isLethalTrap) {
    if (S.heroFocus && S.heroFocus.kind === 'trap') {
      S.heroFocus.lethal = true;
      S.heroFocus.until = performance.now() + 6500;
      S.heroFocus.view = focusView;
    } else if (S.lastTrapHit) {
      const t = S.lastTrapHit;
      startHeroFocus({
        view: focusView,
        kind: 'trap',
        x: t.x,
        y: t.y,
        floor: t.floor,
        trapKind: t.kind,
        lethal: true,
        ms: 6500,
      });
    }
  }

  S.slowMo = true;
  S.timeScale = isLethalTrap ? 0.1 : 0.15;
  S.slowMoFocus = focusView;
  S.slowMoPulse = 0;
  sfx('slowMo');
  if (reason === 'chest_me' || reason === 'chest_foe') sfx('chest');
  else sfx('hurt');
  const match = $('screen-match');
  if (match) {
    match.classList.add('slow-mo');
    match.classList.toggle('slow-mo-bot', flashBot);
    match.classList.toggle('slow-mo-top', !flashBot);
  }

  addFx(focusView, eventTitle, '#ffe08a', 3500);
  // Softer flash so enlarged trap/char stays visible
  flashOverlay($(flashBot ? 'flash-bot' : 'flash-top'), eventTitle, isLethalTrap ? 900 : 2000);

  if (S.mode && S.mode.startsWith('online') && S.net) {
    S.net.send({
      type: 'gameover',
      winner: winner === 'me' ? 'host_or_self' : 'other',
      reason,
      from: S.mode,
    });
  }

  clearTimeout(S._endTimer);
  clearTimeout(S._slowTimer);
  clearTimeout(S._bannerTimer);

  if (isLethalTrap) {
    // Phase 1: enlarge trap+char (~3.2s)
    // Phase 2: climax card hold (~3s)
    // Phase 3: result
    S._bannerTimer = setTimeout(() => {
      showClimaxBanner(iWon, reasonText, eventTitle, bannerIcon);
    }, 3200);
    S._slowTimer = setTimeout(() => {
      S.slowMo = false;
      S.timeScale = 1;
      if (match) match.classList.remove('slow-mo', 'slow-mo-bot', 'slow-mo-top');
      sfx(iWon ? 'win' : 'lose');
      if (banner) {
        banner.classList.add('fade-out');
        setTimeout(() => banner.classList.remove('show', 'fade-out', 'win', 'lose'), 350);
      }
      showResultScreen(iWon, reasonText);
    }, 6200);
  } else {
    showClimaxBanner(iWon, reasonText, eventTitle, bannerIcon);
    S._slowTimer = setTimeout(() => {
      S.slowMo = false;
      S.timeScale = 1;
      if (match) match.classList.remove('slow-mo', 'slow-mo-bot', 'slow-mo-top');
      sfx(iWon ? 'win' : 'lose');
      if (banner) {
        banner.classList.add('fade-out');
        setTimeout(() => banner.classList.remove('show', 'fade-out', 'win', 'lose'), 350);
      }
      showResultScreen(iWon, reasonText);
    }, 2800);
  }
}

function endReasonLabel(reason, iWon) {
  switch (reason) {
    case 'chest_me':
      return '相手の家の宝箱を見つけた！';
    case 'chest_foe':
      return '相手に自分の宝箱を取られた…';
    case 'hp_foe':
      return '罠で相手の体力をゼロにした！';
    case 'hp_me':
      return '罠で体力がゼロになった…';
    default:
      return iWon ? '対戦に勝利しました' : '対戦に敗北しました';
  }
}

function reasonIcon(reason) {
  if (reason === 'chest_me' || reason === 'chest_foe') return '💎';
  if (reason === 'hp_me' || reason === 'hp_foe') return '💔';
  return '🏁';
}

function drawResultChestReveal(chest, reason) {
  const wrap = $('result-chest-reveal');
  const loc = $('result-chest-loc');
  const canvas = $('result-chest-canvas');
  const label = wrap && wrap.querySelector('.result-chest-label');
  if (!wrap || !canvas || !chest) {
    if (wrap) {
      wrap.classList.add('hidden');
      wrap.classList.remove('visible');
    }
    return;
  }
  wrap.classList.remove('hidden');
  wrap.classList.add('visible');
  if (label) {
    label.textContent = reason === 'hp_me'
      ? '体力ゼロ…相手が仕掛けた宝箱はここ'
      : '相手が仕掛けた宝箱';
  }
  if (loc) {
    loc.textContent = `${floorLabel(chest.floor)} ／ マス (${chest.x + 1}, ${chest.y + 1})`;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  // Parent may still be laying out — fall back to fixed size so map always draws
  let cssW = canvas.clientWidth || wrap.clientWidth || 260;
  if (cssW < 80) cssW = 260;
  const cssH = Math.max(120, Math.floor(cssW * 0.7));
  canvas.style.width = cssW + 'px';
  canvas.style.height = cssH + 'px';
  canvas.width = Math.floor(cssW * dpr);
  canvas.height = Math.floor(cssH * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#101820';
  ctx.fillRect(0, 0, cssW, cssH);

  const cs = Math.max(1, Math.floor(Math.min(cssW / COLS, cssH / ROWS)));
  const ox = Math.floor((cssW - COLS * cs) / 2);
  const oy = Math.floor((cssH - ROWS * cs) / 2);
  drawHouse(ctx, blueprint, null, chest.floor, {
    showChest: false,
    showTraps: false,
    ox, oy, cellSize: cs,
  });
  ctx.fillStyle = 'rgba(255, 210, 80, 0.28)';
  ctx.fillRect(ox + chest.x * cs, oy + chest.y * cs, cs, cs);
  ctx.strokeStyle = '#ffe08a';
  ctx.lineWidth = 2;
  ctx.strokeRect(ox + chest.x * cs + 1, oy + chest.y * cs + 1, cs - 2, cs - 2);
  drawChestSprite(ctx, ox + chest.x * cs, oy + chest.y * cs, cs);
}

/** On ANY loss (宝箱を取られた／体力ゼロなど), show opponent chest location. */
function showResultScreen(iWon, reasonText) {
  try { if (window.__nkVisitBattleEnd) window.__nkVisitBattleEnd(iWon ? 'win' : 'lose'); } catch (_) {}
  // リプレイ: 対戦の記録を端末内（IndexedDB）に保存し、結果画面に「リプレイを見ますか？」を出す
  try {
    const ov0 = $('result-overlay');
    if (ov0) ov0.querySelectorAll('.rp-end').forEach((n) => n.remove());
    if (S._rec) {
      const rec = S._rec; S._rec = null;
      const savedP = rec.finish(rpMeta(iWon));
      attachEndPrompt(ov0, savedP);
    }
  } catch (_) { /* never block the result screen */ }
  const overlay = $('result-overlay');
  const title = $('result-title');
  const reasonEl = $('result-reason');
  const sub = $('result-sub');
  const chestReveal = $('result-chest-reveal');
  if (!overlay) return;
  overlay.classList.add('show', iWon ? 'win' : 'lose');
  overlay.classList.remove(iWon ? 'lose' : 'win');
  if (iWon) {
    title.textContent = '勝利！';
    title.className = 'win';
    sub.textContent = 'もう一度挑戦するか、タイトルへ戻れます';
    if (chestReveal) {
      chestReveal.classList.add('hidden');
      chestReveal.classList.remove('visible');
    }
  } else {
    title.textContent = '敗北…';
    title.className = 'lose';
    sub.textContent = '罠の置き方や探索ルートを変えて再挑戦！';
    const chest = S.theirHouse && S.theirHouse.chest;
    const reason = S.endReason || '';
    if (chest && chestReveal) {
      chestReveal.classList.remove('hidden');
      chestReveal.classList.add('visible');
      // Double rAF so overlay layout is ready (incl. hp_me after long climax)
      requestAnimationFrame(() => {
        requestAnimationFrame(() => drawResultChestReveal(chest, reason));
      });
    } else if (chestReveal) {
      chestReveal.classList.add('hidden');
      chestReveal.classList.remove('visible');
    }
  }
  if (reasonEl) reasonEl.textContent = '理由：' + reasonText;
  refreshPointsUi(S._pointsGained);
  const matchAlmost = $('match-almost');
  if (matchAlmost) { matchAlmost.classList.add('hidden'); matchAlmost.classList.remove('show'); }
  paintResultRank({
    searchMs: S._lastSearchMs,
    windowMs: S._rankLocal && S._rankLocal.windowMs,
    isPb: S._rankLocal && S._rankLocal.isPb,
    prevBestMs: S._rankLocal && S._rankLocal.prevBestMs,
    server: S._rankServer,
  }, { won: iWon, com: S.mode === 'com' && comTier() === 'strong' });
  const lvEl = $('result-enemy-lv');
  if (lvEl) {
    const ch = S.mode === 'com' ? S._enemyLvChange : null;
    if (ch) {
      const r = tierRecord();
      const arrow = ch.after > ch.before ? '（強くなった！）' : ch.after < ch.before ? '（少し弱くなった）' : '';
      lvEl.innerHTML = `敵Lv ${ch.before} → <b>${ch.after}</b><span class="rl-c">${arrow}</span><br class="rl-br"><small>勝率 ${winRateText(r)}（${r.w}勝${r.l}敗）</small>`;
      lvEl.classList.remove('hidden');
    } else {
      lvEl.textContent = '';
      lvEl.classList.add('hidden');
    }
  }
}

/* ---------- Match loop ---------- */
/** After any trap: freeze that character for the whole hit effect, and drop held input. */
const TRAP_LOCK_MS = 1450;
function lockAfterTrap(who) {
  const until = performance.now() + TRAP_LOCK_MS;
  if (who === 'me') {
    S._lockMeUntil = until;
    S.holdDir = null;          // a held d-pad / key must be pressed again
    S._holdCancelled = true;
  } else {
    S._lockFoeUntil = until;
  }
}
function isTrapLocked(who) {
  return performance.now() < ((who === 'me' ? S._lockMeUntil : S._lockFoeUntil) || 0);
}

function onTrapHit(who, tr) {
  const kind = tr.kind === TRAP_PIT ? TRAP_PIT : TRAP_BOMB;
  const isPit = kind === TRAP_PIT;
  const dmg = isPit ? PIT_DAMAGE : BOMB_DAMAGE;
  const view = who === 'me' ? 'bot' : 'top';
  const ex = who === 'me' ? S.me : S.foe;
  const willEnd = who === 'me' ? S.myHp <= dmg : S.foeHp <= dmg;

  S.lastTrapHit = { who, floor: tr.floor, x: tr.x, y: tr.y, kind };

  startHeroFocus({
    view,
    kind: 'trap',
    x: tr.x,
    y: tr.y,
    floor: tr.floor,
    trapKind: kind,
    px: ex ? ex.x : tr.x,
    py: ex ? ex.y : tr.y,
    lethal: willEnd,
    ms: willEnd ? 6500 : 1400,
  });

  if (who === 'me') {
    S.myHp = Math.max(0, Math.round((S.myHp - dmg) * 2) / 2);
    if (isPit) {
      // Delay drop so the enlarge shot shows char + pit together
      clearTimeout(S._pitTimerMe);
      const victim = S.me;
      // Lock input until the drop resolves (prevents walking onto other pits mid-fall)
      lockAfterTrap('me');
      S._holdCancelled = true;
      S._pitTimerMe = setTimeout(() => {
        const dropped = victim && dropFromTrap(victim, tr);
        // Camera stays on the cell but now shows the lower floor (no pit sprite there)
        if (dropped && S.heroFocus && S.heroFocus.kind === 'trap' && S.heroFocus.x === tr.x && S.heroFocus.y === tr.y) { S.heroFocus.floor = victim.floor; S.heroFocus.kind = 'land'; }
        if (dropped && !S.ended) {
          // Chain fall: only the pit directly below (same x,y) can trigger
          // wait for the drop-in landing animation before the next pit fires
          clearTimeout(S._chainTimerMe);
          S._chainTimerMe = setTimeout(() => {
            if (!S.ended && S.me === victim) checkHazards(victim, S.myTriggered, (t2) => onTrapHit('me', t2), () => onChestFound('me'), TRAP_PIT);
          }, FALL_LAND_MS);
        }
        if (S.mode && S.mode.startsWith('online') && S.net && victim) {
          S.net.send({
            type: 'pos',
            floor: victim.floor,
            x: victim.x,
            y: victim.y,
            hp: S.myHp,
          });
        }
      }, willEnd ? 2800 : 900);
      addFx('bot', '落とし穴！', '#aa66ff');
      playFallFx('bot', tr.floor, !willEnd, 900);
      if (S.myHp > 0) sfx('pit');
    } else {
      lockAfterTrap('me');
      addFx('bot', '爆弾だ！', '#ff4444');
      flashOverlay($('flash-bot'), '💥 爆弾！', 600);
      if (S.myHp > 0) sfx('trap');
    }
    if (S.myHp <= 0) endGame('foe', 'hp_me');
  } else {
    S.foeHp = Math.max(0, Math.round((S.foeHp - dmg) * 2) / 2);
    // Same-match learning: caution around hit + door-adjacent bias (this match only)
    if (S.foe) aiBoostDangerAround(S.foe, tr.floor, tr.x, tr.y);
    if (isPit && S.foe) {
      clearTimeout(S._pitTimerFoe);
      const victim = S.foe;
      lockAfterTrap('foe');
      S._pitTimerFoe = setTimeout(() => {
        const dropped = victim && dropFromTrap(victim, tr);
        // Camera stays on the cell but now shows the lower floor (no pit sprite there)
        if (dropped && S.heroFocus && S.heroFocus.kind === 'trap' && S.heroFocus.x === tr.x && S.heroFocus.y === tr.y) { S.heroFocus.floor = victim.floor; S.heroFocus.kind = 'land'; }
        if (dropped && !S.ended) {
          clearTimeout(S._chainTimerFoe);
          S._chainTimerFoe = setTimeout(() => {
            if (!S.ended && S.foe === victim) checkHazards(victim, S.foeTriggered, (t2) => onTrapHit('foe', t2), () => onChestFound('foe'), TRAP_PIT);
          }, FALL_LAND_MS);
        }
      }, willEnd ? 2800 : 900);
      addFx('top', '落とし穴作動！', '#aa66ff');
      playFallFx('top', tr.floor, !willEnd, 900);
      if (S.foeHp > 0) sfx('pit');
    } else {
      lockAfterTrap('foe');
      addFx('top', '爆弾作動！', '#ffaa00');
      flashOverlay($('flash-top'), '💥 爆弾作動！', 600);
      if (S.foeHp > 0) sfx('trap');
    }
    if (S.foeHp <= 0) endGame('me', 'hp_foe');
  }
  updateHpBars();
  if (S.mode && S.mode.startsWith('online') && S.net) {
    const reportEx = who === 'me' ? S.me : S.foe;
    S.net.send({
      type: 'trap',
      who,
      floor: tr.floor,
      x: tr.x,
      y: tr.y,
      kind,
      myHp: S.myHp,
      foeHp: S.foeHp,
      // Pit drop is delayed locally; position updates after drop
      newFloor: (!isPit && reportEx) ? reportEx.floor : tr.floor,
      newX: (!isPit && reportEx) ? reportEx.x : tr.x,
      newY: (!isPit && reportEx) ? reportEx.y : tr.y,
    });
  }
}

function onChestFound(who) {
  const ex = who === 'me' ? S.me : S.foe;
  const chest = ex && ex.house && ex.house.chest;
  if (chest) {
    startHeroFocus({
      view: who === 'me' ? 'bot' : 'top',
      kind: 'chest',
      x: chest.x,
      y: chest.y,
      floor: chest.floor,
      px: ex.x,
      py: ex.y,
      ms: 3000,
    });
  }
  if (who === 'me') {
    addFx('bot', '宝箱ゲット！', '#ffd700');
    flashOverlay($('flash-bot'), '💎 宝箱発見！', 1600);
    endGame('me', 'chest_me');
  } else {
    addFx('top', '相手が宝箱を発見！', '#ffd700');
    flashOverlay($('flash-top'), '💎 相手が発見！', 1600);
    endGame('foe', 'chest_foe');
  }
  if (S.mode && S.mode.startsWith('online') && S.net) {
    S.net.send({ type: 'chest', who });
  }
}

function applyMoveFromInput() {
  if (S.ended || !S.me) return;
  if (isTrapLocked('me')) return;
  if (!S.holdDir) return;
  if (S.moveCooldown > 0) return;
  const map = { u: [0, -1], d: [0, 1], l: [-1, 0], r: [1, 0] };
  const d = map[S.holdDir];
  if (!d) return;
  if (tryMove(S.me, d[0], d[1])) {
    S.moveCooldown = MOVE_COOLDOWN_MS;
    maybeRecordPlayerPathHeat(S.me);
    checkHazards(S.me, S.myTriggered, (tr) => onTrapHit('me', tr), () => onChestFound('me'));
    syncPos();
  }
}

function syncPos() {
  if (S.mode && S.mode.startsWith('online') && S.net && S.me) {
    S.net.send({
      type: 'pos',
      floor: S.me.floor,
      x: S.me.x,
      y: S.me.y,
      hp: S.myHp,
    });
  }
}

let aiTimer = 0;
/** Player hold-to-move cooldown; COM steps are never faster than this (same rule). */
const MOVE_COOLDOWN_MS = 140;
/**
 * COM step interval: slightly faster with memory level + late healthy (capped).
 * 敵Lv blends this toward a human expert pace (Lv100): 215ms normally, 195ms mid-match,
 * 172ms late on known tiles — still slower than the 140ms hold-to-move limit a human has, so
 * COM never moves faster than a person could.
 */
const AI_EXPERT_STEP_MS = { base: 215, mid: 195, late: 172 };
function aiStepIntervalMs(exArg) {
  const ex0 = exArg || S.foe;
  return Math.round(aiStepIntervalBase(ex0) * (1 + 0.2 * aiEase(ex0)));
}
function aiStepIntervalBase(exArg) {
  if (S.mode !== 'com') return 380;
  const ex = exArg || S.foe;
  const lv = comMemoryLevel();
  // Like a person: quick over tiles already walked (known safe), careful on new tiles —
  // on an unknown tile only 40% of the expert speed-up applies.
  const sk = aiSkillT(ex) * (ex && ex.memory && ex.memory.lastStepKnown === false ? 0.4 : 1);
  const mix = (cur, expert) => Math.round(cur + (Math.min(cur, expert) - cur) * sk);
  const lvCut = Math.min(55, (lv - 1) * 5); // Lv1:0 … Lv11:50ms faster base
  if (!ex || !ex.memory) return mix(Math.max(210, 270 - lvCut), AI_EXPERT_STEP_MS.base);
  const phase = ex.memory.phase || 0;
  const visited = ex.visited ? ex.visited.size : 0;
  const healthy = (ex === S.foe ? S.foeHp : S.myHp) >= MAX_HP * 0.6;
  if (healthy && (phase > 80 || visited >= 48)) return mix(Math.max(175, 200 - lvCut * 0.45), AI_EXPERT_STEP_MS.late);
  if (healthy && phase > 55) return mix(Math.max(190, 235 - lvCut * 0.55), AI_EXPERT_STEP_MS.mid);
  return mix(Math.max(210, 270 - lvCut), AI_EXPERT_STEP_MS.base);
}



function tick(ts) {
  animId = requestAnimationFrame(tick);
  const rawDt = Math.min(50, ts - (lastTs || ts));
  lastTs = ts;
  const scale = S.slowMo ? (S.timeScale || 0.18) : 1;
  const dt = rawDt * scale;
  S.time += dt;
  if (S.slowMo) S.slowMoPulse = (S.slowMoPulse || 0) + rawDt;

  if (S.phase !== 'match') return;

  if (!S.ended && !S.ingameTipOpen) {
    S.moveCooldown = Math.max(0, S.moveCooldown - dt);
    applyMoveFromInput();

    if ((S.mode === 'local' || S.mode === 'com') && S.foe) {
      aiTimer += dt;
      if (!isTrapLocked('foe') && aiTimer > Math.max(MOVE_COOLDOWN_MS, aiStepIntervalMs()) + (S._aiGap || 0)) {
        aiTimer = 0;
        aiStep(S.foe);
        S._aiGap = aiPauseAfterStep(S.foe);
        checkHazards(S.foe, S.foeTriggered, (tr) => onTrapHit('foe', tr), () => onChestFound('foe'));
      }
    }
  }

  // FX age in sim-time so they hang during slow-mo
  for (const f of S.fx) f.age += dt;
  S.fx = S.fx.filter((f) => f.age < f.life);

  updateChestAlarms();

  const drawNow = performance.now();
  if (ctxTop && S.foe) {
    redrawMatchView(ctxTop, canvTop, S.foe, S.myHouse, true, S.foeTriggered, true, drawNow);
  }
  if (ctxBot && S.me) {
    redrawMatchView(ctxBot, canvBot, S.me, S.theirHouse, false, S.myTriggered, false, drawNow);
  }
  // リプレイ録画（描いた状態をそのまま記録。ゲームの処理には影響しない）
  if (S._rec) S._rec.frame(drawNow);

  // Repeat alarm blip while anyone is in a chest room
  if (!S.ended && S.chestAlarm && S.chestAlarm.top) {
    if (S._alarmPulseAt == null) S._alarmPulseAt = 0;
    S._alarmPulseAt += dt;
    if (S._alarmPulseAt > 900) {
      S._alarmPulseAt = 0;
      try { sfx('alarm'); } catch (_) {}
    }
  } else {
    S._alarmPulseAt = 0;
  }
}

/* ---------- Networking handlers ---------- */
function handleNetMessage(msg) {
  if (!msg || !msg.type) return;
  switch (msg.type) {
    case 'house':
      S.theirHouse = parseHouse(msg.house);
      setStatus($('net-status'), '相手の家データを受信しました', 'ok');
      maybeStartOnlineMatch();
      break;
    case 'ready':
      S.peerReady = true;
      setStatus($('net-status'), '相手の準備完了', 'ok');
      maybeStartOnlineMatch();
      break;
    case 'pos':
      if (S.foe) {
        S.foe.floor = msg.floor;
        S.foe.x = msg.x;
        S.foe.y = msg.y;
      }
      break;
    case 'trap':
      if (msg.who === 'me') {
        // Peer hit a trap in our house
        const key = `${msg.floor},${msg.x},${msg.y}`;
        S.foeTriggered.add(key);
        S.foeHp = typeof msg.myHp === 'number' ? msg.myHp : Math.max(0, Math.round((S.foeHp - (msg.kind === TRAP_PIT ? PIT_DAMAGE : BOMB_DAMAGE)) * 2) / 2);
        const willEnd = S.foeHp <= 0;
        S.lastTrapHit = {
          who: 'foe',
          floor: msg.floor,
          x: msg.x,
          y: msg.y,
          kind: msg.kind === TRAP_PIT ? TRAP_PIT : TRAP_BOMB,
        };
        startHeroFocus({
          view: 'top',
          kind: 'trap',
          x: msg.x,
          y: msg.y,
          floor: msg.floor,
          trapKind: msg.kind === TRAP_PIT ? TRAP_PIT : TRAP_BOMB,
          lethal: willEnd,
          ms: willEnd ? 6500 : 1400,
        });
        if (msg.kind === TRAP_PIT) {
          addFx('top', '落とし穴作動！', '#aa66ff');
          playFallFx('top', msg.floor, !willEnd, 900);
          // Floor drop arrives via later pos sync after peer's delayed drop
        } else {
          addFx('top', '爆弾作動！', '#ffaa00');
        }
        updateHpBars();
        if (S.foeHp <= 0) endGame('me', 'hp_foe');
      }
      break;
    case 'chest':
      if (msg.who === 'me') {
        const chest = S.myHouse && S.myHouse.chest;
        if (chest) {
          startHeroFocus({
            view: 'top',
            kind: 'chest',
            x: chest.x,
            y: chest.y,
            floor: chest.floor,
            ms: 3000,
          });
        }
        endGame('foe', 'chest_foe');
      }
      break;
    case 'gameover':
      break;
    default:
      break;
  }
}

function maybeStartOnlineMatch() {
  if (S.iAmReady && S.peerReady && S.theirHouse && S.theirHouse.chest) {
    startMatch();
  }
}


/* ---------- Tutorial ---------- */
const TUTORIAL_STEPS = [
  {
    title: 'ゲームの概要',
    body: '自分の家に宝箱を1つと罠を10個置きます。\nお互いの家を探索し、相手が隠した宝箱を見つけましょう。',
    tip: '守りと攻めが同時進行する対戦ゲームです。',
  },
  {
    title: '勝ち方',
    body: '次のどちらかで勝利です。\n・先に相手の宝箱を見つける\n・相手の体力を0にする',
    tip: '宝箱ハントと罠の両方が勝ち筋になります。',
  },
  {
    title: '家の設計',
    body: '宝箱1個・罠10個は必須です。\n罠は「爆弾」（ハート1.5個）と「落とし穴」（ハート1個）の2種類。\n1Fの落とし穴は下に落ちないので、爆弾向きです。\n真下の階の同じマスにも落とし穴があると連続落下（1個ごとに1ダメージ）！',
    tip: '宝箱は見つかりにくい場所に隠そう。',
  },
  {
    title: '対戦画面',
    body: '上画面：相手があなたの家を探索中\n下画面：あなたが相手の家を探索中\n上下を見比べながら立ち回りましょう。',
    tip: null,
  },
  {
    title: '罠のルール',
    body: '罠は1回だけ発動します。\n一度踏まれたあとは安全な床になります。',
    tip: '発動済みの場所は通っても大丈夫。',
  },
  {
    title: '操作方法',
    body: '十字キー（画面下の▲▼◀▶）で移動します。\n階段マスに乗ると階を移動できます。',
    tip: 'キーボードの矢印／WASDでも操作できます。',
  },
  {
    title: 'アラーム',
    body: '相手があなたの宝箱がある部屋に入ると、上画面が赤く点滅します。\nこの警報はあなた側にだけ出ます（相手には見えません）。',
    tip: '点滅したら相手が近い合図！',
  },
  {
    title: 'はじめ方',
    body: 'まずは「COM対戦」がおすすめです。\n一人で設計と探索の流れを練習しましょう。\n準備ができたらタイトルへ戻るか、そのままCOMへ進めます。',
    tip: 'オンラインはルームコードで友だちと対戦。',
  },
  {
    title: 'ランキング',
    body: 'ランカーレベルで3回連続して勝つと、各試合の「探し始めから終わりまで」の時間の合計がランキングに載ります（短いほど上位、ミリ秒単位）。\n4連勝以降は、その連勝の中の直近3勝の合計がいちばん良いものが残ります。負けると連勝はリセット。対人戦は記録されません。',
    tip: '2連勝すると「あと1勝でランキング挑戦！」と出ます。',
  },
];

let tutorialStep = 0;
/** When help is opened mid-game: { screen, phase } to restore */
let tutorialReturn = null;

function openTutorial(fromGame = false) {
  if (!fromGame) tutorialReturn = null;
  tutorialStep = 0;
  S.phase = 'tutorial';
  S.holdDir = null;
  renderTutorial();
  showScreen('screen-tutorial');
  const home = $('btn-tutorial-home');
  if (home) home.textContent = tutorialReturn ? 'ゲームへ戻る' : '戻る';
}

function openTutorialFromGame() {
  if (S.phase !== 'setup' && S.phase !== 'match') return;
  const screen = S.phase === 'setup' ? 'screen-setup' : 'screen-match';
  tutorialReturn = { screen, phase: S.phase };
  // Hide tip card while browsing full tutorial (keep queue)
  const tipEl = $('ingame-tip');
  if (tipEl) tipEl.classList.add('hidden');
  S.ingameTipOpen = false;
  if (S.phase === 'match') searchClockPause();
  openTutorial(true);
}

function leaveTutorial() {
  if (tutorialReturn) {
    const ret = tutorialReturn;
    tutorialReturn = null;
    S.phase = ret.phase;
    showScreen(ret.screen);
    if (ret.phase === 'match') syncSearchClock();
    const home = $('btn-tutorial-home');
    if (home) home.textContent = '戻る';
    if (ret.phase === 'setup') {
      requestAnimationFrame(() => {
        drawSetup();
        updateSetupHud();
      });
      // Resume tip if one was mid-show
      if (tipShowing) {
        const tipEl = $('ingame-tip');
        if (tipEl) tipEl.classList.remove('hidden');
        S.ingameTipOpen = true;
      } else {
        maybeShowNextTip();
      }
    } else if (ret.phase === 'match') {
      resizeCanvases();
      updateHpBars();
      lastTs = 0;
      if (tipShowing) {
        const tipEl = $('ingame-tip');
        if (tipEl) tipEl.classList.remove('hidden');
        S.ingameTipOpen = true;
      } else {
        maybeShowNextTip();
      }
    }
    return;
  }
  goTitle();
}

function renderTutorial() {
  const total = TUTORIAL_STEPS.length;
  const step = Math.max(0, Math.min(tutorialStep, total - 1));
  tutorialStep = step;
  const data = TUTORIAL_STEPS[step];
  const ind = $('tutorial-step-ind');
  const title = $('tutorial-step-title');
  const body = $('tutorial-body');
  const tip = $('tutorial-tip');
  const prev = $('btn-tutorial-prev');
  const next = $('btn-tutorial-next');
  const extra = $('tutorial-extra');
  const card = $('tutorial-card');

  if (ind) ind.textContent = `${step + 1}/${total}`;
  if (title) title.textContent = data.title;
  if (body) body.textContent = data.body;
  if (tip) {
    if (data.tip) {
      tip.textContent = data.tip;
      tip.classList.remove('hidden');
    } else {
      tip.textContent = '';
      tip.classList.add('hidden');
    }
  }
  if (prev) prev.disabled = step <= 0;
  const last = step >= total - 1;
  if (next) next.textContent = last ? (tutorialReturn ? 'ゲームへ戻る' : 'タイトルへ') : '次へ';
  if (extra) extra.classList.toggle('hidden', !last || !!tutorialReturn);
  if (card) card.scrollTop = 0;
}

function tutorialNext() {
  if (tutorialStep >= TUTORIAL_STEPS.length - 1) {
    leaveTutorial();
    return;
  }
  tutorialStep += 1;
  renderTutorial();
}

function tutorialPrev() {
  if (tutorialStep <= 0) return;
  tutorialStep -= 1;
  renderTutorial();
}

/* ---------- In-game guided tips ---------- */
const INGAME_TUT_KEY = 'househouse-ingame-tut-v1';
const INGAME_TIPS = {
  'setup-enter': '宝箱1つ＋罠10個を置く。全部置くと対戦開始できる',
  'setup-chest': '次は爆弾や落とし穴を10個',
  'setup-ready': '準備完了を押して対戦へ',
  'match-start': '上＝相手があなたの家／下＝あなたが探索。十字キーで移動',
  'match-trap': '罠は1回だけ、あとは安全',
  'match-alarm': '相手が宝箱部屋に入ると上画面が赤く点滅',
};
const INGAME_TIP_IDS = Object.keys(INGAME_TIPS);

function loadIngameTut() {
  try {
    const raw = localStorage.getItem(INGAME_TUT_KEY);
    if (!raw) return { done: false, seen: {} };
    if (raw === '1' || raw === 'done' || raw === 'skip') return { done: true, seen: {} };
    const data = JSON.parse(raw);
    if (data === true || data === 1) return { done: true, seen: {} };
    if (data && typeof data === 'object') {
      return { done: !!data.done, seen: data.seen && typeof data.seen === 'object' ? data.seen : {} };
    }
  } catch (_) {}
  return { done: false, seen: {} };
}

function saveIngameTut(state) {
  try {
    localStorage.setItem(INGAME_TUT_KEY, JSON.stringify(state));
  } catch (_) {}
}

let ingameTut = loadIngameTut();
let tipQueue = [];
let tipShowing = null;

function isIngameTutActive() {
  return !ingameTut.done;
}

function enqueueTip(id) {
  if (!isIngameTutActive()) return;
  if (!INGAME_TIPS[id]) return;
  if (ingameTut.seen[id]) return;
  if (tipShowing === id || tipQueue.includes(id)) return;
  tipQueue.push(id);
  maybeShowNextTip();
}

function maybeShowNextTip() {
  if (tipShowing) return;
  if (!isIngameTutActive()) return;
  if (S.phase !== 'setup' && S.phase !== 'match') return;
  while (tipQueue.length) {
    const id = tipQueue.shift();
    if (ingameTut.seen[id]) continue;
    tipShowing = id;
    const el = $('ingame-tip');
    const text = $('ingame-tip-text');
    const okBtn = $('btn-ingame-tip-ok');
    if (text) text.textContent = INGAME_TIPS[id] || '';
    if (okBtn) okBtn.textContent = tipQueue.length ? '次へ' : 'わかった';
    if (el) el.classList.remove('hidden');
    S.ingameTipOpen = true;
    S.holdDir = null;
    syncSearchClock();
    return;
  }
}

function dismissCurrentTip() {
  if (!tipShowing) return;
  ingameTut.seen[tipShowing] = true;
  if (INGAME_TIP_IDS.every((id) => ingameTut.seen[id])) {
    ingameTut.done = true;
  }
  saveIngameTut(ingameTut);
  tipShowing = null;
  const el = $('ingame-tip');
  if (el) el.classList.add('hidden');
  S.ingameTipOpen = false;
  syncSearchClock();
  maybeShowNextTip();
}

function skipAllIngameTips() {
  tipQueue = [];
  tipShowing = null;
  ingameTut.done = true;
  saveIngameTut(ingameTut);
  const el = $('ingame-tip');
  if (el) el.classList.add('hidden');
  S.ingameTipOpen = false;
  syncSearchClock();
}

function hideIngameTipUi() {
  tipQueue = [];
  tipShowing = null;
  const el = $('ingame-tip');
  if (el) el.classList.add('hidden');
  S.ingameTipOpen = false;
  syncSearchClock();
}

/* ---------- Flow ---------- */
function goTitle() {
  rpAbort();
  S.phase = 'title';
  loadBattleCount(document.getElementById('meta-battles'));
  refreshStreakUi();
  retryPending();
  tutorialReturn = null;
  hideIngameTipUi();
  cancelQuickMatch();
  if (S.net) { S.net.destroy(); S.net = null; }
  showScreen('screen-title');
  refreshPointsUi();
  refreshComMemoryUi();
  cancelAnimationFrame(animId);
  const home = $('btn-tutorial-home');
  if (home) home.textContent = '戻る';
}

function startSetup() {
  rpAbort();
  S.phase = 'setup';
  S.myHouse = createEmptyHouseData();
  S.theirHouse = createEmptyHouseData();
  S.setupFloor = 0;
  S.setupTool = 'chest';
  S.setupWhich = 'mine';
  S.localStep = 0;
  S.iAmReady = false;
  S.peerReady = false;
  S.revealSecrets = false;
  S._celebratedSetup = false;
  clearTimeout(S._setupDoneTimer);
  const doneBanner = $('setup-done-banner');
  if (doneBanner) doneBanner.classList.remove('show', 'fade-out');
  const readyBtn = $('btn-ready');
  if (readyBtn) {
    readyBtn.disabled = true;
    readyBtn.textContent = `準備完了（罠 0/${MAX_TRAPS}）`;
  }
  showScreen('screen-setup');
  refreshComMemoryUi();
  updateSetupHud();
  requestAnimationFrame(() => {
    drawSetup();
    updateSetupHud(); // again after paint — avoid stale enabled state from last match
    enqueueTip('setup-enter');
  });
  setStatus($('setup-status'), `マスをタップして配置。宝箱1つ＋罠${MAX_TRAPS}個必須。`, '');
}

function isSetupFullyPlaced(house) {
  return !!(house && house.chest && house.traps && house.traps.length >= MAX_TRAPS);
}

function maybeCelebrateSetupComplete(house) {
  if (!isSetupFullyPlaced(house)) {
    S._celebratedSetup = false;
    return;
  }
  if (S._celebratedSetup) return; // once until incomplete again
  S._celebratedSetup = true;
  setStatus($('setup-status'), `仕掛け完了！ 宝箱＋罠${MAX_TRAPS}個`, 'ok');
  enqueueTip('setup-ready');
  showSetupDone(
    `${setupDoneSummary(house)}\n準備完了で対戦へ`,
    null
  );
}

function setupDoneSummary(house) {
  const traps = (house && house.traps) ? house.traps.length : 0;
  const bombs = (house && house.traps) ? house.traps.filter((t) => t.kind !== TRAP_PIT).length : 0;
  const pits = traps - bombs;
  const parts = [];
  if (house && house.chest) parts.push('宝箱OK');
  parts.push(`罠 ${traps}/${MAX_TRAPS}`);
  if (bombs) parts.push(`爆弾${bombs}`);
  if (pits) parts.push(`落とし穴${pits}`);
  return parts.join(' ／ ');
}

function showSetupDone(detail, thenFn) {
  const banner = $('setup-done-banner');
  const detailEl = $('setup-done-detail');
  const titleEl = banner && banner.querySelector('.setup-done-title');
  if (titleEl) titleEl.textContent = '仕掛け完了！';
  if (detailEl) detailEl.textContent = detail || '';
  if (banner) {
    banner.classList.remove('fade-out', 'hidden');
    banner.classList.add('show');
  }
  try { sfx('ready'); } catch (_) {}
  clearTimeout(S._setupDoneTimer);
  S._setupDoneTimer = setTimeout(() => {
    if (banner) {
      banner.classList.add('fade-out');
      setTimeout(() => banner.classList.remove('show', 'fade-out'), 320);
    }
    if (typeof thenFn === 'function') thenFn();
  }, 1600);
}

function onReadySetup() {
  const house = S.setupWhich === 'mine' ? S.myHouse : S.theirHouse;
  const v = validateHouse(house, blueprint);
  if (!v.ok) {
    setStatus($('setup-status'), v.msg, 'warn');
    return;
  }

  if (S.mode === 'com') {
    S._comMemory = loadComMemory();
    // COM house obeys exactly the same placement rules as the player's (validateHouse)
    for (let tries = 0; tries < 8; tries++) {
      S.theirHouse = generateComHouse(blueprint, {
        pathHeat: S._comMemory.pathHeat || {},
        level: S._comMemory.level || 1,
        // 敵Lv → trap-placement judgment only (same trap count / rules as the player)
        skill: (comBehaviourFor(currentEnemyLevel(), comTier()).aiLv - 1) / (ENEMY_LV_MAX - 1),
        ease: comBehaviourFor(currentEnemyLevel(), comTier()).ease,
      });
      if (validateHouse(S.theirHouse, blueprint).ok) break;
    }
    setStatus($('setup-status'), 'COMが家を設計しました…', 'ok');
    refreshComMemoryUi();
    try { sfx('ready'); } catch (_) {}
    startMatch();
    return;
  }

  if (S.mode === 'local') {
    if (S.setupWhich === 'mine') {
      S.setupWhich = 'theirs';
      S.localStep = 1;
      S.setupFloor = 0;
      S.setupTool = 'chest';
      updateSetupHud();
      drawSetup();
      setStatus($('setup-status'), '次に相手（練習用）の家を設計してください', 'ok');
      return;
    }
    try { sfx('ready'); } catch (_) {}
    startMatch();
    return;
  }

  S.iAmReady = true;
  if (S.net) {
    S.net.send({ type: 'house', house: S.myHouse });
    S.net.send({ type: 'ready' });
  }
  setStatus($('setup-status'), '準備完了 — 相手を待っています…', 'ok');
  $('btn-ready').disabled = true;
  try { sfx('ready'); } catch (_) {}
  maybeStartOnlineMatch();
}


/* ---------- COM search-time clock (ranking). Excludes tip / help overlays. ---------- */
function searchClockStart() {
  if (S.mode !== 'com' || S.ended) return;
  if (!S._searchRunStart) S._searchRunStart = performance.now();
}
function searchClockPause() {
  if (S._searchRunStart) {
    S._searchAcc = (S._searchAcc || 0) + (performance.now() - S._searchRunStart);
    S._searchRunStart = 0;
  }
}
function searchClockMs() {
  let n = S._searchAcc || 0;
  if (S._searchRunStart) n += performance.now() - S._searchRunStart;
  return Math.max(0, Math.round(n));
}
function syncSearchClock() {
  if (S.mode !== 'com' || S.phase !== 'match' || S.ended || S.ingameTipOpen) searchClockPause();
  else searchClockStart();
}

/* ---------- リプレイ（js/replay.js） ---------- */
function rpAbort() { if (S._rec) { try { S._rec.abort(); } catch (_) {} S._rec = null; } }
function rpModeTag() {
  if (S.mode === 'com') return comTier() === 'strong' ? 'strong' : 'normal';
  if (S.mode && S.mode.startsWith('online')) return 'pvp';
  if (S.mode === 'local') return 'local';
  return 'normal';
}
function rpMeta(iWon) {
  const mode = rpModeTag();
  const pt = typeof S._pointsGained === 'number' ? S._pointsGained : 0;
  return { mode, won: !!iWon, hp: Number(S.myHp) || 0, foeHp: Number(S.foeHp) || 0, maxHp: MAX_HP, reason: S.endReason || '', pt: mode === 'pvp' ? 0 : pt, lv: S._enemyLv || 0 };
}
const rpEx = (e) => (e ? { floor: e.floor, x: e.x, y: e.y, foundChest: !!e.foundChest } : null);
const RP_REC_HOOKS = {
  header: () => ({ my: parseHouse(S.myHouse), their: parseHouse(S.theirHouse), skin: playerSkinId() }),
  paused: () => !!S.ingameTipOpen || S.phase !== 'match' || !($('screen-match') && $('screen-match').classList.contains('active')),
  snap: () => ({
    me: rpEx(S.me), foe: rpEx(S.foe),
    mT: [...S.myTriggered], fT: [...S.foeTriggered],
    fx: S.fx.map((f) => ({ view: f.view, text: f.text, color: f.color, age: f.age, life: f.life })),
    hero: S.heroFocus ? { ...S.heroFocus } : null,
    sm: !!S.slowMo, smf: S.slowMoFocus || null, smp: S.slowMoPulse || 0,
    ca: S.chestAlarm ? { top: !!S.chestAlarm.top, bot: !!S.chestAlarm.bot } : null,
    t: S.time, rv: !!S.revealSecrets, en: !!S.ended, er: S.endReason || '',
    fh: S._fallHide ? { ...S._fallHide } : {},
  }),
  onSample: null,
};
const RP_KEYS = ['me', 'foe', 'myHouse', 'theirHouse', 'myTriggered', 'foeTriggered', 'fx', 'heroFocus', 'slowMo', 'slowMoFocus', 'slowMoPulse', 'chestAlarm', 'time', 'revealSecrets', 'ended', 'endReason', '_fallHide', '_rpSkin'];
/** Replay: draw a recorded frame with the same redrawMatchView() (S is swapped only for the draw, then restored). */
function rpDraw(R, hdr, vnow) {
  if (!canvTop || !canvBot || !ctxTop || !ctxBot) { canvTop = $('canvas-top'); canvBot = $('canvas-bot'); resizeCanvases(); }
  const saved = {};
  for (const k of RP_KEYS) saved[k] = S[k];
  try {
    S.me = R.me; S.foe = R.foe; S.myHouse = hdr.my; S.theirHouse = hdr.their;
    S.myTriggered = new Set(R.mT || []); S.foeTriggered = new Set(R.fT || []);
    S.fx = R.fx || []; S.heroFocus = R.hero || null;
    S.slowMo = !!R.sm; S.slowMoFocus = R.smf || null; S.slowMoPulse = R.smp || 0;
    S.chestAlarm = R.ca || { top: false, bot: false };
    S.time = R.t || 0; S.revealSecrets = !!R.rv; S.ended = !!R.en; S.endReason = R.er || '';
    S._fallHide = R.fh || {}; S._rpSkin = hdr.skin || null;
    if (ctxTop && S.foe) redrawMatchView(ctxTop, canvTop, S.foe, S.myHouse, true, S.foeTriggered, true, vnow);
    if (ctxBot && S.me) redrawMatchView(ctxBot, canvBot, S.me, S.theirHouse, false, S.myTriggered, false, vnow);
  } finally {
    for (const k of RP_KEYS) S[k] = saved[k];
  }
}
function rpInit() {
  initReplay({
    show: () => { showScreen('screen-match'); },
    showMenu: () => { showScreen('screen-replay-menu'); },
    goTitle: () => goTitle(),
    leaveGame: () => goTitle(),
    layout: () => { canvTop = $('canvas-top'); canvBot = $('canvas-bot'); resizeCanvases(); },
    draw: rpDraw,
  });
}
if (typeof window !== 'undefined' && /[?&]debug=1\b/.test(location.search)) window.__hhRp = { hooks: RP_REC_HOOKS, rpDraw, S };

function startMatch() {
  // bc: count once per match start (COM / local always; online: host only)
  // 対人戦 (online host): visit-log START now, abacus bc only when the match completes (endGame)
  if (S.phase !== 'match' && S.mode !== 'online-guest') {
    if (S.mode === 'online-host') { visitBattleStart('pvp'); S._pvpBcPending = true; }
    else hitBattleCounter(S.mode === 'com' ? (comTier() === 'strong' ? 'strong' : 'normal') : null);
  }
  S.phase = 'match';
  S.ended = false;
  S.winner = null;
  S.revealSecrets = false;
  S.myHp = MAX_HP;
  S.foeHp = MAX_HP;
  S.myTriggered = new Set();
  S.foeTriggered = new Set();
  S._lockMeUntil = 0;
  S._lockFoeUntil = 0;
  S.fx = [];
  S.holdDir = null;
  S.moveCooldown = 0;
  S.chestAlarm = { top: false, bot: false };
  aiTimer = 0;

  // Normalize trap kinds (migration for any old data)
  S.myHouse = parseHouse(S.myHouse);
  S.theirHouse = parseHouse(S.theirHouse);

  S.me = makeExplorer(S.theirHouse, 'me');
  S.foe = makeExplorer(S.myHouse, 'foe');

  // Pathfinding uses PAST memory only (no live untriggered maphack).
  // What COM observed this match is recorded at match end (finalizeComMatchMemory).
  S._comMemory = loadComMemory();
  S._pathHeatDirty = false;
  // 敵Lv is fixed for the whole match (from the record before this match)
  S._enemyLv = S.mode === 'com' ? currentEnemyLevel() : 0;
  { const bh = S.mode === 'com' ? comBehaviourFor(S._enemyLv, comTier()) : { aiLv: 0, ease: 0 }; S._aiLv = bh.aiLv; S._ease = bh.ease; }
  S._aiGap = S.mode === 'com' ? aiFirstDelayMs() : 0;
  S._enemyLvChange = null;
  if (S.foe) {
    if (!S.foe.memory) {
      S.foe.memory = { stuck: 0, phase: 0, lastDx: 0, lastDy: 0, recent: [], escapeGoal: null, dangerHeat: {}, trapsHit: 0 };
    }
    S.foe.memory.dangerHeat = {};
    S.foe.memory.trapsHit = 0;
  }

  showScreen('screen-match');
  $('result-overlay').classList.remove('show', 'win', 'lose');
  const rcr = $('result-chest-reveal');
  if (rcr) { rcr.classList.add('hidden'); rcr.classList.remove('visible'); }
  const eb = $('end-banner');
  if (eb) eb.classList.remove('show', 'fade-out', 'win', 'lose');
  clearTimeout(S._endTimer);
  clearTimeout(S._slowTimer);
  S.slowMo = false;
  S.timeScale = 1;
  S.heroFocus = null;
  S.lastTrapHit = null;
  clearTimeout(S._pitTimerMe);
  clearTimeout(S._pitTimerFoe);
  clearTimeout(S._chainTimerMe);
  clearTimeout(S._chainTimerFoe);
  S._fallHide = {};
  clearTimeout(S._bannerTimer);
  clearTimeout(S._setupDoneTimer);
  const matchEl = $('screen-match');
  if (matchEl) matchEl.classList.remove('slow-mo', 'slow-mo-bot', 'slow-mo-top');

  canvTop = $('canvas-top');
  canvBot = $('canvas-bot');
  resizeCanvases();
  updateHpBars();
  rpAbort();
  S._rec = ReplayRecorder.create(RP_REC_HOOKS);

  lastTs = 0;
  cancelAnimationFrame(animId);
  animId = requestAnimationFrame(tick);

  // Drop any leftover setup tip UI before match tips
  if (tipShowing && String(tipShowing).startsWith('setup-')) {
    ingameTut.seen[tipShowing] = true;
    tipShowing = null;
    const tipEl = $('ingame-tip');
    if (tipEl) tipEl.classList.add('hidden');
    S.ingameTipOpen = false;
    saveIngameTut(ingameTut);
  }
  tipQueue = tipQueue.filter((id) => !String(id).startsWith('setup-'));
  enqueueTip('match-start');
  enqueueTip('match-trap');

  S._searchAcc = 0;
  S._searchRunStart = 0;
  S._rankStart = null;
  S._rankServer = null;
  S._rankLocal = null;
  S._lastSearchMs = 0;
  setRankContext(S.mode === 'com' && comTier() === 'strong');
  refreshStreakUi();
  if (S.mode === 'com') {
    if (comTier() === 'strong') {
      S._rankStart = beginComRankMatch();
      showAlmostMatchBanner();
    }
    syncSearchClock();
  }
}

/* ---------- Online: 対戦相手を探す (random matchmaking, see net.js QuickMatch) ---------- */
let quickMatch = null;
function cancelQuickMatch() {
  if (quickMatch) { quickMatch.cancel(); quickMatch = null; }
}
function showLobbyPart(part) {
  $('lobby-code-wrap').classList.toggle('hidden', part !== 'code');
  $('lobby-join-wrap').classList.toggle('hidden', part !== 'join');
  $('lobby-search-wrap').classList.toggle('hidden', part !== 'search');
}
function attachOnlineSession(session, role) {
  S.net = session;
  S.net.onStatus = (m) => setStatus($('net-status'), m, '');
  S.net.onMessage = handleNetMessage;
  S.net.onPeerLost = () => setStatus($('net-status'), '相手が切断しました', 'warn');
  S.mode = role === 'host' ? 'online-host' : 'online-guest';
  startSetup();
  S.net.flushQueue();
}
async function findOpponent() {
  cancelQuickMatch();
  if (S.net) { S.net.destroy(); S.net = null; }
  showScreen('screen-lobby');
  showLobbyPart('search');
  const wrap = $('lobby-search-wrap');
  wrap.classList.add('searching');
  wrap.classList.remove('no-match');
  $('btn-search-retry').classList.add('hidden');
  $('btn-search-com').classList.add('hidden');
  $('btn-lobby-back').textContent = 'キャンセル';
  $('search-msg').textContent = '対戦相手を探しています…';
  $('search-left').textContent = '';
  setStatus($('net-status'), '同じゲームを遊んでいる人と自動でつなぎます', '');
  const qm = new QuickMatch({
    waitMs: 30000,
    onStatus: (st) => {
      if (quickMatch !== qm) return;
      $('search-msg').textContent = st.msg;
      $('search-left').textContent = st.left != null ? `残り ${Math.max(0, Math.ceil(st.left / 1000))} 秒` : '';
    },
  });
  quickMatch = qm;
  try {
    const res = await qm.run();
    if (quickMatch !== qm) { if (res.session) res.session.destroy(); return; }
    quickMatch = null;
    if (res.session) {
      $('btn-lobby-back').textContent = 'タイトルへ';
      wrap.classList.remove('searching');
      attachOnlineSession(res.session, res.role);
      return;
    }
    wrap.classList.remove('searching');
    wrap.classList.add('no-match');
    $('search-msg').textContent = '今は対戦相手がいません';
    $('search-left').textContent = 'しばらくしてからもう一度探すか、COMと対戦してください';
    $('btn-search-retry').classList.remove('hidden');
    $('btn-search-com').classList.remove('hidden');
    $('btn-lobby-back').textContent = 'タイトルへ';
    setStatus($('net-status'), '', '');
  } catch (e) {
    if (quickMatch !== qm) return;
    quickMatch = null;
    wrap.classList.remove('searching');
    wrap.classList.add('no-match');
    $('search-msg').textContent = '接続できませんでした';
    $('search-left').textContent = '通信状態を確認して、もう一度お試しください';
    $('btn-search-retry').classList.remove('hidden');
    $('btn-search-com').classList.remove('hidden');
    $('btn-lobby-back').textContent = 'タイトルへ';
    setStatus($('net-status'), String((e && (e.type || e.message)) || e), 'warn');
  }
}

/* ---------- Online room UI ---------- */
async function createRoom() {
  setStatus($('net-status'), 'PeerJS読み込み中…', '');
  showScreen('screen-lobby');
  showLobbyPart('code');
  $('btn-lobby-back').textContent = 'タイトルへ';
  $('room-code-display').textContent = '------';
  try {
    S.net = new NetSession();
    S.net.onStatus = (m) => setStatus($('net-status'), m, '');
    S.net.onMessage = handleNetMessage;
    S.net.onPeerLost = () => setStatus($('net-status'), '相手が切断しました', 'warn');
    S.mode = 'online-host';
    const code = await S.net.host();
    $('room-code-display').textContent = code;
    setStatus($('net-status'), 'この6桁コードを相手に伝えてください', 'ok');
    const check = setInterval(() => {
      if (S.net && S.net.conn && S.net.conn.open) {
        clearInterval(check);
        startSetup();
      }
    }, 200);
  } catch (e) {
    setStatus($('net-status'), '接続失敗: ' + (e.message || e) + ' — ローカル練習を使ってください', 'warn');
  }
}

async function joinRoom() {
  const code = normalizeRoomCode($('join-code-input').value);
  if (!isValidRoomCode(code)) {
    setStatus($('net-status'), '6桁の数字のルームコードを入力', 'warn');
    return;
  }
  setStatus($('net-status'), '接続中…', '');
  try {
    S.net = new NetSession();
    S.net.onStatus = (m) => setStatus($('net-status'), m, '');
    S.net.onMessage = handleNetMessage;
    S.net.onPeerLost = () => setStatus($('net-status'), '相手が切断しました', 'warn');
    S.mode = 'online-guest';
    await S.net.join(code);
    startSetup();
  } catch (e) {
    setStatus($('net-status'), '参加失敗: ' + (e.message || e), 'warn');
  }
}

function showJoinLobby() {
  showScreen('screen-lobby');
  showLobbyPart('join');
  $('btn-lobby-back').textContent = 'タイトルへ';
  setStatus($('net-status'), 'ホストの6桁ルームコードを入力', '');
  S.mode = 'online-guest';
}

/* ---------- Input binding ---------- */
function bindControls() {
  document.querySelectorAll('.dpad-btn').forEach((btn) => {
    const dir = btn.dataset.dir;
    bindHold(
      btn,
      () => { if (!S.ingameTipOpen) S.holdDir = dir; },
      () => { if (S.holdDir === dir) S.holdDir = null; }
    );
  });

  const keyMap = {
    ArrowUp: 'u', ArrowDown: 'd', ArrowLeft: 'l', ArrowRight: 'r',
    w: 'u', W: 'u', s: 'd', S: 'd', a: 'l', A: 'l', d: 'r', D: 'r',
  };
  window.addEventListener('keydown', (e) => {
    if (keyMap[e.key] && S.phase === 'match' && !S.ingameTipOpen) {
      e.preventDefault();
      // After a trap cancels the hold, ignore OS key auto-repeat until a fresh press
      if (e.repeat && S._holdCancelled) return;
      S._holdCancelled = false;
      S.holdDir = keyMap[e.key];
    }
  });
  window.addEventListener('keyup', (e) => {
    if (keyMap[e.key] && S.holdDir === keyMap[e.key]) S.holdDir = null;
  });

  bindTap($('btn-create'), () => { unlockAudio(); sfx('tap'); createRoom(); });
  bindTap($('btn-find'), () => { unlockAudio(); sfx('tap'); findOpponent(); });
  bindTap($('btn-search-retry'), () => { sfx('tap'); findOpponent(); });
  bindTap($('btn-search-com'), () => { unlockAudio(); sfx('tap'); cancelQuickMatch(); S.mode = 'com'; S.comDiff = 'normal'; startSetup(); });
  bindTap($('btn-copy-code'), async () => {
    const code = $('room-code-display').textContent.trim();
    if (!/^\d{6}$/.test(code)) return;
    try { await navigator.clipboard.writeText(code); setStatus($('net-status'), 'コードをコピーしました：' + code, 'ok'); }
    catch (_) { setStatus($('net-status'), 'コピーできませんでした。コード ' + code + ' を相手に伝えてください', 'warn'); }
  });
  if (navigator.share) $('btn-share-code').classList.remove('hidden');
  bindTap($('btn-share-code'), () => {
    const code = $('room-code-display').textContent.trim();
    if (!/^\d{6}$/.test(code) || !navigator.share) return;
    try { window.__nkVisitShare && window.__nkVisitShare(); } catch (_) {}
    navigator.share({ title: 'トリックハウスバトル', text: 'トリックハウスバトルで対戦しよう！「部屋に入る」でコード ' + code + ' を入力してね', url: 'https://nikkukyuu-code.github.io/househouse/game/' }).catch(() => {});
  });
  bindTap($('btn-join'), () => { unlockAudio(); sfx('tap'); showJoinLobby(); });
  bindTap($('btn-com'), () => {
    unlockAudio();
    sfx('tap');
    S.mode = 'com';
    S.comDiff = 'normal';
    startSetup();
  });
  bindTap($('btn-com-strong'), () => {
    unlockAudio();
    sfx('tap');
    S.mode = 'com';
    S.comDiff = 'strong';
    startSetup();
  });
  bindTap($('btn-tutorial'), () => {
    unlockAudio();
    sfx('tap');
    openTutorial();
  });
  bindTap($('btn-tutorial-home'), () => {
    sfx('tap');
    leaveTutorial();
  });
  bindTap($('btn-tutorial-prev'), () => {
    sfx('tap');
    tutorialPrev();
  });
  bindTap($('btn-tutorial-next'), () => {
    sfx('tap');
    tutorialNext();
  });
  bindTap($('btn-tutorial-com'), () => {
    unlockAudio();
    sfx('tap');
    S.mode = 'com';
    S.comDiff = 'normal';
    startSetup();
  });
  bindTap($('btn-join-go'), () => joinRoom());
  bindTap($('btn-lobby-back'), () => goTitle());

  document.querySelectorAll('.floor-tab').forEach((btn) => {
    bindTap(btn, () => {
      S.setupFloor = Number(btn.dataset.floor);
      updateSetupHud();
      drawSetup();
    });
  });
  document.querySelectorAll('.tool-btn').forEach((btn) => {
    const select = (e) => {
      if (e) e.preventDefault();
      S.setupTool = btn.dataset.tool || 'chest';
      updateSetupHud();
      const label = btn.textContent.trim();
      setStatus($('setup-status'), `${label} を選択 — 床をタップして配置`, 'ok');
      sfx('tap');
    };
    bindTap(btn, select);
    btn.addEventListener('pointerdown', select, { passive: false });
  });
  bindTap($('btn-ready'), () => {
    if (S.ingameTipOpen) return;
    onReadySetup();
  });
  bindTap($('btn-setup-back'), () => goTitle());
  bindTap($('btn-help-setup'), () => {
    unlockAudio();
    sfx('tap');
    openTutorialFromGame();
  });
  bindTap($('btn-help-match'), () => {
    unlockAudio();
    sfx('tap');
    openTutorialFromGame();
  });
  bindTap($('btn-ingame-tip-ok'), () => {
    sfx('tap');
    dismissCurrentTip();
  });
  bindTap($('btn-ingame-tip-skip'), () => {
    sfx('tap');
    skipAllIngameTips();
  });

  const sc = $('setup-canvas');
  let lastPlaceTs = 0;
  const onPlace = (e) => {
    e.preventDefault();
    const now = Date.now();
    if (now - lastPlaceTs < 80) return; // debounce click+touch double fire
    lastPlaceTs = now;
    setupCanvasTap(e);
  };
  sc.addEventListener('pointerdown', onPlace, { passive: false });
  sc.addEventListener('click', onPlace);
  sc.addEventListener('touchend', onPlace, { passive: false });

  // Digits-only on join input
  const joinInput = $('join-code-input');
  if (joinInput) {
    joinInput.addEventListener('input', () => {
      joinInput.value = joinInput.value.replace(/\D/g, '').slice(0, 6);
    });
  }

  bindTap($('btn-again'), () => {
    if (S.mode === 'local' || S.mode === 'com') {
      startSetup();
    } else {
      goTitle();
    }
  });
  bindTap($('btn-title'), () => goTitle());
  bindTap($('btn-ranking'), () => {
    unlockAudio();
    sfx('tap');
    openRanking();
  });
  rpInit();
  bindTap($('btn-replay'), () => {
    unlockAudio();
    sfx('tap');
    openReplayMenu();
  });
  bindRankingUi();
  // タイトルのメダル欄: 押すとランキングを開く（順位とメダルはこのときだけ取得して保存。タイトル表示では通信しない）
  bindTap($('title-medals'), () => {
    unlockAudio();
    sfx('tap');
    openRanking();
  });
  bindTap($('btn-shop'), () => {
    sfx('tap');
    openHouseShop();
  });
  bindTap($('btn-shop-back'), () => {
    sfx('tap');
    goTitle();
  });
  const shopList = $('shop-list');
  if (shopList) { shopList.addEventListener('click', onShopListClick); attachScrollHint(shopList); }
  attachScrollHint($('tutorial-card'));
  refreshStreakUi();
  retryPending();
  installDebugHook();

  window.addEventListener('resize', () => {
    resizeCanvases();
    if (S.phase === 'setup') drawSetup();
  });
}


function refreshGameMeta() {
  const verEl = document.getElementById('meta-version');
  if (verEl) verEl.textContent = GAME_VERSION;

  const badge = document.getElementById('meta-visits-badge');
  const visitEl = document.getElementById('meta-visits');
  const LAST_KEY = 'househouse_visitLast';
  const readLast = () => {
    try {
      const n = Number(localStorage.getItem(LAST_KEY));
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    } catch (_) {
      return 0;
    }
  };
  const writeLast = (n) => {
    try {
      const prev = readLast();
      if (n > prev) localStorage.setItem(LAST_KEY, String(n));
    } catch (_) { /* ignore */ }
  };
  const showVisits = (n) => {
    if (visitEl) visitEl.textContent = 'アクセス ' + n.toLocaleString('ja-JP') + '回';
  };
  const last = readLast();
  if (last > 0) showVisits(last);

  // Hide flaky badge image; prefer stable numeric count (never go backwards).
  if (badge) {
    badge.removeAttribute('src');
    badge.style.display = 'none';
  }

  let done = false;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => {
    try { if (ctrl) ctrl.abort(); } catch (_) {}
  }, 2500);
  fetch('https://abacus.jasoncameron.dev/hit/nikkukyuu/househouse?_=' + Date.now(), {
    method: 'GET',
    mode: 'cors',
    cache: 'no-store',
    signal: ctrl ? ctrl.signal : undefined,
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      clearTimeout(timer);
      if (done) return;
      const n = Number(data && data.value);
      if (!Number.isFinite(n) || !visitEl) {
        if (last <= 0 && visitEl) visitEl.textContent = 'アクセス —';
        return;
      }
      done = true;
      const best = Math.max(Math.floor(n), last);
      writeLast(best);
      showVisits(best);
    })
    .catch(() => {
      clearTimeout(timer);
      if (last <= 0 && visitEl) visitEl.textContent = 'アクセス —';
    });
}

export async function init() {
  refreshGameMeta();
  loadBattleCount(document.getElementById('meta-battles'));
  // House photo textures (floors/walls/furniture); procedural fallback if missing
  try { await preloadTextures(); } catch (_) { /* keep solid-color fallback */ }
  lockTouch($('app'));
  let lastTouch = 0;
  document.addEventListener(
    'touchend',
    (e) => {
      const now = Date.now();
      if (now - lastTouch <= 300) e.preventDefault();
      lastTouch = now;
    },
    { passive: false }
  );

  bindControls();
  showScreen('screen-title');
  S._comMemory = loadComMemory();
  refreshPointsUi();
  refreshComMemoryUi();
  loadMutePref();
  syncMuteButton();

  const unlockOnce = () => {
    unlockAudio();
  };
  document.addEventListener('pointerdown', unlockOnce, { once: true });

  const muteBtn = $('btn-mute');
  if (muteBtn) {
    bindTap(muteBtn, () => {
      setMuted(!isMuted());
      syncMuteButton();
      if (!isMuted()) sfx('tap');
    });
  }

  loadPeerJS().then((ok) => {
    const note = $('peer-note');
    if (note) {
      note.textContent = ok
        ? 'オンライン対戦OK（部屋番号は6桁の数字）'
        : 'オンライン準備失敗 — COM対戦は遊べます';
    }
  });
}

function syncMuteButton() {
  const muteBtn = $('btn-mute');
  if (!muteBtn) return;
  muteBtn.textContent = isMuted() ? '🔇 音オフ' : '🔊 音オン';
  muteBtn.setAttribute('aria-pressed', isMuted() ? 'true' : 'false');
}

/* 各サブ画面左上「◀ 戻る」: 既存の戻るボタンと同じ動作 */
document.querySelectorAll('.sub-back[data-back]').forEach((b) => b.addEventListener('click', () => document.getElementById(b.dataset.back)?.click()));
