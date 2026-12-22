#!/usr/bin/env node
/**
 * Tests for fast nickname numbering + tokenless late registration. TEST Worker only (never production).
 * Usage: node e2e-late.mjs [https://house-ranking-test.nikkukyuu.workers.dev]
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = dirname(fileURLToPath(import.meta.url));
const BASE = process.argv[2] || 'https://house-ranking-test.nikkukyuu.workers.dev';
if (!/house-ranking-test/.test(BASE)) { console.error('Refusing to run tests against production'); process.exit(2); }
const ORIGIN = 'http://localhost:8080';
let failed = 0;
function ok(name, cond, extra) {
  if (cond) console.log('OK  ', name);
  else { console.log('FAIL', name, extra === undefined ? '' : JSON.stringify(extra)); failed++; }
}
async function call(path, { method = 'GET', body, now } = {}) {
  const h = { Origin: ORIGIN };
  if (body) h['Content-Type'] = 'application/json';
  if (now) h['X-Test-Now'] = String(now);
  const t0 = performance.now();
  const r = await fetch(BASE + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, j, ms: Math.round(performance.now() - t0) };
}
function seal(token, payload) {
  const r = spawnSync('node', [join(ROOT, 'sealcli.mjs'), token, JSON.stringify(payload)], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('sealcli failed: ' + (r.stderr || r.stdout));
  return JSON.parse(r.stdout);
}
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => x.toString(16).padStart(2, '0')).join('');
// Test clock: far in the past, strictly increasing 2 h apart, so the per-IP 10/h registration limit never trips
// and later real-time registrations from this IP are unaffected.
let tclock = Date.now() - 1500 * 3600e3 + Math.floor(Math.random() * 3600e3);
const tnow = () => (tclock += 2 * 3600e3);
const reg = (nickname) => call('/register', { method: 'POST', body: { nickname }, now: tnow() });

// ---------- 1. nickname numbering ----------
console.log('--- nickname numbering (名無し x50+) ---');
const seeded = [];
for (let i = 0; i < 56; i++) { const r = await reg(''); if (!r.j.ok) { ok('seed register ' + i, false, r); break; } seeded.push(r); }
const names = seeded.map((r) => r.j.nickname);
ok('56 anonymous registrations all ok', seeded.length === 56);
ok('all nicknames unique', new Set(names).size === names.length);
ok('all start with 名無し', names.every((n) => n.startsWith('名無し')));
const nums = names.map((n) => (n === '名無し' ? 1 : Number(n.slice(3))));
ok('numbers are all >= 1 and integer', nums.every((n) => Number.isInteger(n) && n >= 1));
const maxSeed = Math.max(...nums);
console.log('   seeded max number:', maxSeed, ' slowest seed register ms:', Math.max(...seeded.map((r) => r.ms)));
// Real-time-ish register with 56+ anonymous players present
const timings = [];
for (let i = 0; i < 4; i++) {
  const r = await reg('');
  timings.push(r.ms);
  ok('register #' + (i + 1) + ' with >=56 名無し present returns < 1000 ms', r.j.ok && r.ms < 1000, { ms: r.ms, j: r.j });
  names.push(r.j.nickname);
}
console.log('   register timings (ms):', timings.join(', '));
ok('no duplicate nicknames after further registers', new Set(names).size === names.length);
const gaps = (() => { const all = names.map((n) => (n === '名無し' ? 1 : Number(n.slice(3)))).sort((a, b) => a - b); return all; })();
console.log('   highest 名無し number now:', gaps[gaps.length - 1]);

// smallest free number is reused (same semantic as the old loop)
const base = '採番' + Date.now().toString(36).slice(-4);
const a = await reg(base), b2 = await reg(base), c2 = await reg(base);
ok('1st plain, 2nd=2, 3rd=3', a.j.nickname === base && b2.j.nickname === base + '2' && b2.j.adjusted && c2.j.nickname === base + '3', [a.j, b2.j, c2.j]);
// rename b (=base2) to something else -> base2 is free again, next register takes it
const rn = await call('/nickname', { method: 'POST', body: { id: b2.j.id, secret: b2.j.secret, nickname: base + 'x' } });
ok('nickname change ok', rn.j.ok && rn.j.nickname === base + 'x', rn.j);
const d2 = await reg(base);
ok('freed number reused', d2.j.nickname === base + '2', d2.j);
const same = await call('/nickname', { method: 'POST', body: { id: c2.j.id, secret: c2.j.secret, nickname: base + '3' } });
ok('same nickname is a no-op', same.j.ok && same.j.nickname === base + '3' && !same.j.adjusted, same.j);
const takeA = await call('/nickname', { method: 'POST', body: { id: c2.j.id, secret: c2.j.secret, nickname: base } });
ok('rename to taken name gets next free number', takeA.j.ok && takeA.j.adjusted && takeA.j.nickname !== base, takeA.j);
// 12-char names truncate for the number
const long12 = ('' + Date.now()).slice(-12);
const l1 = await reg(long12);
const l2 = await reg(long12);
ok('12-char name: 2nd = first 11 chars + 2', l1.j.nickname === long12 && l2.j.nickname === long12.slice(0, 11) + '2', [l1.j.nickname, l2.j.nickname]);
let lastL; for (let i = 3; i <= 11; i++) lastL = await reg(long12);
ok('12-char name: 11th = first 10 chars + 11 (2-digit suffix)', lastL.j.nickname === long12.slice(0, 10) + '11', lastL.j.nickname);
// concurrency: 8 parallel registers with the same base => all distinct (UNIQUE collisions retried)
const cb = 'Par' + Date.now().toString(36).slice(-5);
const cn = tnow();
const par = await Promise.all(Array.from({ length: 8 }, () => call('/register', { method: 'POST', body: { nickname: cb }, now: cn })));
const parNames = par.map((r) => r.j.nickname);
ok('8 concurrent registers: no 500s and all unique', par.every((r) => r.j.ok) && new Set(parNames).size === 8, par.map((r) => r.j.ok ? r.j.nickname : r.j));

// ---------- 2. tokenless late registration ----------
console.log('--- tokenless late registration ---');
const p1 = (await reg('')).j; const p2 = (await reg('')).j;
const T = Date.now();
function lateBody(pl, { lid = hex(16), s, w = 1, e, d, p, tamper = false } = {}) {
  const payload = { s, w, e, d, k: lid };
  if (p) payload.p = p;
  const sl = seal('late:' + lid, payload);
  if (tamper) { const buf = Buffer.from(sl.ct, 'base64'); buf[2] ^= 1; sl.ct = buf.toString('base64'); }
  return { body: { id: pl.id, secret: pl.secret, lid, ...sl, late: true }, lid };
}
const sub = (x) => call('/match/submit', { method: 'POST', body: x.body });

const L1 = lateBody(p1, { s: 5000, e: T - 60000, d: 9000 });
const L2 = lateBody(p1, { s: 6000, e: T - 40000, d: 9000 });
const L3 = lateBody(p1, { s: 7000, e: T - 20000, d: 9000 });
const r1 = await sub(L1), r2 = await sub(L2), r3 = await sub(L3);
ok('late win1 accepted (streak 1)', r1.j.ok && r1.j.won && r1.j.streak === 1 && r1.j.late, r1.j);
ok('late win2 accepted (streak 2, no window)', r2.j.ok && r2.j.streak === 2 && r2.j.windowMs == null, r2.j);
ok('late win3 gives window 18000 + rank', r3.j.ok && r3.j.streak === 3 && r3.j.windowMs === 18000 && r3.j.updated && r3.j.rank >= 1, r3.j);
const dup = await sub(L3);
ok('resending the same lid is a harmless duplicate', dup.j.ok && dup.j.duplicate && dup.status === 200, dup.j);
const dupOther = await call('/match/submit', { method: 'POST', body: { ...L3.body, id: p2.id, secret: p2.secret } });
ok('same lid from another account rejected (409)', !dupOther.j.ok && dupOther.status === 409, dupOther.j);
const board = await call('/ranking?period=alltime&id=' + p1.id);
ok('alltime board lists the late result (18000)', board.j.ok && board.j.me && board.j.me.ms === 18000, board.j.me);
const wk = await call('/ranking?period=week&id=' + p1.id);
ok('week board lists the late result', wk.j.ok && wk.j.me && wk.j.me.ms === 18000, wk.j.me);
// a normal (token) match afterwards continues the streak: 4th win with token
const st = await call('/match/start', { method: 'POST', body: { id: p1.id, secret: p1.secret } });
await new Promise((r) => setTimeout(r, 1700));
const tsl = seal(st.j.token, { s: 2500, w: 1 });
const t4 = await call('/match/submit', { method: 'POST', body: { id: p1.id, secret: p1.secret, token: st.j.token, ...tsl } });
ok('token win after late wins continues streak (4) and window = 6000+7000+2500', t4.j.ok && t4.j.streak === 4 && t4.j.windowMs === 15500, t4.j);

// rejections
const bad = [];
const rej = async (name, x, code, status) => {
  const r = await sub(x);
  ok('reject ' + name, !r.j.ok && (code ? r.j.error === code : true) && (status ? r.status === status : true), { status: r.status, j: r.j });
};
await rej('tampered seal', lateBody(p2, { s: 5000, e: T - 5000, d: 9000, tamper: true }), 'seal');
await rej('seal for another lid', (() => { const x = lateBody(p2, { s: 5000, e: T - 5000, d: 9000 }); x.body.lid = hex(16); return x; })(), 'seal');
await rej('seal bound to another player (p)', lateBody(p2, { s: 5000, e: T - 5000, d: 9000, p: p1.id }), 'seal');
await rej('missing lid', { body: { id: p2.id, secret: p2.secret } }, 'token');
await rej('bad lid', { body: { id: p2.id, secret: p2.secret, lid: 'zz' } }, 'token');
await rej('ended 8 days ago', lateBody(p2, { s: 5000, e: T - 8 * 86400e3, d: 9000 }), 'expired');
await rej('ended in the future', lateBody(p2, { s: 5000, e: T + 3600e3, d: 9000 }), 'expired');
await rej('duration too short', lateBody(p2, { s: 100, e: T - 5000, d: 100 }), 'fast');
await rej('duration too long', lateBody(p2, { s: 5000, e: T - 5000, d: 7 * 3600e3 }), 'time');
await rej('search time > duration + 2s', lateBody(p2, { s: 20000, e: T - 5000, d: 9000 }), 'time');
await rej('search time implausibly fast (<200ms)', lateBody(p2, { s: 50, e: T - 5000, d: 9000 }), 'cap');
await rej('wrong secret', { body: { ...lateBody(p2, { s: 5000, e: T - 5000, d: 9000 }).body, secret: 'nope' } }, 'auth', 401);
// a loss resets the streak at its position; accepted, won=false
const Ls = lateBody(p2, { s: 8000, w: 0, e: T - 1000, d: 9000 });
const rl = await sub(Ls);
ok('late loss accepted and streak 0', rl.j.ok && rl.j.won === false && rl.j.streak === 0, rl.j);
// hourly cap (20/h per player)
const p3 = (await reg('')).j;
let capHit = null, accepted = 0;
for (let i = 0; i < 22; i++) {
  const r = await sub(lateBody(p3, { s: 8000, w: 0, e: T - 2000 - i, d: 9000 }));
  if (r.j.ok) accepted++; else { capHit = r; break; }
}
ok('hourly cap: 20 accepted, then 429', accepted === 20 && capHit && capHit.status === 429 && capHit.j.error === 'rate', { accepted, capHit: capHit && capHit.j });

// ---------- 3. plain endpoints still fine ----------
console.log('--- regression ---');
for (const p of ['day', 'week', 'month', 'year', 'alltime']) {
  const r = await call('/ranking?period=' + p);
  ok('GET /ranking ' + p + ' 200', r.status === 200 && r.j.ok, r.status);
}
const med = await call('/medals?ids=' + p1.id);
ok('GET /medals 200', med.status === 200 && med.j.ok);
const me = await call('/me', { method: 'POST', body: { id: p1.id, secret: p1.secret } });
ok('/me ok', me.j.ok && me.j.id === p1.id);

console.log(failed ? '\n' + failed + ' failed' : '\nall passed');
process.exit(failed ? 1 : 0);
