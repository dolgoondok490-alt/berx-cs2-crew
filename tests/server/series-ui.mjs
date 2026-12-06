// BERX TOURNAMENT — баг хуваах, ахлагч, map veto (API + UI desktop/mobile)
//   PLAYWRIGHT=<module path> [CHROME_PATH=...] [SHOTS=<dir>] node tests/server/series-ui.mjs
import { spawn } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path'; import net from 'net';
import { fileURLToPath, pathToFileURL } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const procs = []; const run = (args, env, logf) => { const p = spawn('node', args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); const w = fs.createWriteStream(logf); p.stdout.pipe(w); p.stderr.pipe(w); procs.push(p); return p; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'berx-series-'));
const SECRET = 'series-agent-secret-' + 'v'.repeat(24);
const SHOTS = process.env.SHOTS || null; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const [pgPort, sitePort] = [await freePort(), await freePort()];
run([path.join(ROOT, 'tests/skins/fake-supabase.js'), pgPort], {}, path.join(tmp, 'pg.log'));
run([path.join(ROOT, 'server/server.js')], { PORT: sitePort, SUPABASE_URL: `http://127.0.0.1:${pgPort}`, SUPABASE_SECRET_KEY: 'sb_secret_TESTKEY123', SESSION_SECRET: 'series_session_secret_series_session_secret',
  ADMIN_LOGINS: 'a@berx.mn', SERVER_AGENT_SECRET: SECRET }, path.join(tmp, 'site.log'));
const ORIGIN = `http://127.0.0.1:${sitePort}`, B = ORIGIN + '/api', PG = `http://127.0.0.1:${pgPort}`;
for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/health')).ok) break; } catch (e) { /* wait */ } await sleep(150); }
const reg = async (nick, login, sid) => {
  const r = await fetch(B + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nick, login, password: 'secret1' }) });
  const c = r.headers.get('set-cookie').split(';')[0]; const id = (await (await fetch(PG + '/__dump')).json()).users.find(x => x.login === login).id;
  if (sid) await fetch(`${PG}/__patch?t=users&k=id&v=${id}`, { method: 'POST', body: JSON.stringify({ steam_id: sid }) });
  return { c, id, nick };
};
const S = (n) => (76561198000000000n + BigInt(n)).toString();
const ADM = await reg('DUKK', 'a@berx.mn', S(1));
const P = {}; for (const [i, n] of ['BaDU', 'Tootooroo', 'BaykaMy', 'Nocturne', 'Hercules', 'tellmee_', 'Noecrr'].entries()) P[n] = await reg(n, `p${i}@berx.mn`, S(i + 2));
const NOSTEAM = await reg('Guest', 'g@berx.mn', null);
const act = (u, type, payload = {}) => fetch(B + '/action', { method: 'POST', headers: { cookie: u.c, 'content-type': 'application/json' }, body: JSON.stringify({ type, payload }) }).then(async r => ({ s: r.status, j: await r.json() }));
const state = async (u) => (await fetch(B + '/server/state', { headers: { cookie: u.c } })).json();
// online сервер (heartbeat) — «Серверт ачаалах» товч идэвхтэй байна
await fetch(B + '/server/agent/heartbeat', { method: 'POST', headers: { authorization: 'Bearer ' + SECRET, 'content-type': 'application/json' }, body: JSON.stringify({ online: true, map: 'de_mirage', phase: 'warmup', players: [], matchzy: true, agentVersion: '1.6.0', address: '203.0.113.5:27015' }) });

console.log('== баг бүрдүүлэх');
for (const n of ['BaDU', 'BaykaMy', 'Hercules']) ok((await act(P[n], 'server.join', { team: 'CT' })).s === 200, `${n} → Баг 1`);
await sleep(5);
for (const n of ['Tootooroo', 'Nocturne', 'tellmee_']) ok((await act(P[n], 'server.join', { team: 'T' })).s === 200, `${n} → Баг 2`);
let st = await state(ADM);
ok(st.series && st.series.status === 'setup' && st.series.names.team1 === 'Team BaDU' && st.series.names.team2 === 'Team Tootooroo', 'нэр автомат: 1-р слотын хүнээр (Team BaDU / Team Tootooroo)');
ok(st.series.captain.team1 === P.BaDU.id && st.series.captain.team2 === P.Tootooroo.id, 'ахлагч = 1-р слот');
ok((await act(P.BaDU, 'series.setup', { format: 'bo5' })).s >= 400, 'энгийн гишүүн формат сольж чадахгүй');
ok((await act(P.BaDU, 'server.shuffle', {})).s >= 400, 'санамсаргүй хуваалт хасагдсан');
ok((await act(ADM, 'series.setup', { format: 'bo3' })).s === 200 && (await state(ADM)).series.format === 'bo3', 'admin: BO3');
ok((await act(ADM, 'series.name', { team: 'team2', name: 'Team DUKK' })).s === 200 && (await state(ADM)).series.names.team2 === 'Team DUKK', 'admin нэр сольсон: Team DUKK');
ok((await act(ADM, 'series.name', { team: 'team1', name: '<' })).s >= 400, 'буруу нэр татгалзана');

/* ---------- browser ---------- */
const { chromium } = await import(pathToFileURL(path.join(process.env.PLAYWRIGHT, 'index.mjs')).href);
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const errors = [];
async function page(u, vp, tag) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
  await ctx.addCookies([{ name: u.c.split('=')[0], value: u.c.split('=').slice(1).join('='), url: ORIGIN }]);
  await ctx.route(/images\.steamusercontent\.com|steamcdn|avatars\.(steamstatic|akamai)|fonts\.(googleapis|gstatic)/, r => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="#2c3a2a"/></svg>' }));
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} ${e.message}`));
  p.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(`${tag} console ${m.text()}`); });
  return p;
}
const D = await page(ADM, { width: 1440, height: 900 }, 'admin');
await D.goto(ORIGIN + '/#server'); await D.waitForSelector('.tr-card', { timeout: 15000 });
ok(await D.$$eval('.srv-tabs-big button', e => e.map(x => x.textContent.trim()).join('|')).then(t => /BERX TOURNAMENT/.test(t) && /AIM MAP/.test(t)), 'том табууд: BERX TOURNAMENT · AIM MAP');
ok(!(await D.$('.srv-maps')) && !(await D.$('[data-action="srv-shuffle"]')), 'map санал хураалт, санамсаргүй хуваах товч алга');
console.log('\n== серверийн горим');
ok(!!(await D.$('.srv-mode-card .srv-mode.on.closed')) && await D.$eval('.srv-status', e => /Хаалттай/.test(e.textContent)), 'анхдагч горим: 🔒 Хаалттай (admin карт + төлөвийн чип)');
const G = await page(P.Nocturne, { width: 1440, height: 900 }, 'member');
await G.goto(ORIGIN + '/#server'); await G.waitForSelector('.srv-status');
ok(!(await G.$('.srv-mode-card')) && await G.$eval('.srv-status', e => /Сервер хаалттай/.test(e.textContent)) && !(await G.$('.srv-status a[href^="steam://"]')), 'гишүүнд: «🔒 Сервер хаалттай», холбогдох товч алга, горимын карт харагдахгүй');
if (SHOTS) await G.screenshot({ path: SHOTS + '/s0-member-closed.png' });
await D.click('[data-action="srv-mode"][data-v="casual"]'); await D.waitForSelector('.modal'); await D.click('.modal .btn.primary');
await D.waitForSelector('.srv-mode.on.casual', { timeout: 8000 });
ok((await state(P.Nocturne)).serverMode.canJoin === true, 'admin «Энгийн тоглолт» нээсэн → гишүүн холбогдож чадна');
await G.reload(); await G.waitForSelector('.srv-status a[href^="steam://"]', { timeout: 8000 });
ok(true, 'гишүүнд «Серверт холбогдох» идэвхтэй');
if (SHOTS) await D.screenshot({ path: SHOTS + '/s0b-admin-mode.png' });
ok((await act(P.Nocturne, 'server.access', { mode: 'closed' })).s === 403, 'гишүүн горим сольж чадахгүй');
const names = await D.$$eval('.tr-team-name', e => e.map(x => x.textContent));
ok(names[0] === 'Team BaDU' && names[1] === 'Team DUKK', 'UI: Team BaDU vs Team DUKK');
ok((await D.$$('.tr-team .team-slot.captain')).length === 2 && await D.$eval('.tr-team.team1 .team-slot.captain', e => /BaDU/.test(e.textContent) && /Ахлагч/.test(e.textContent)), 'UI: 1-р слот 👑 Ахлагч');
ok(await D.$eval('.tr-card', e => /Map сонгогдоогүй/.test(e.textContent)), 'map сонгоогүй үед хоосон');
if (SHOTS) await D.screenshot({ path: SHOTS + '/s1-desktop-teams.png', fullPage: true });

console.log('\n== veto');
await D.click('[data-action="tr-veto-start"]'); await D.click('.modal [data-action="confirm-yes"], .modal .btn.primary').catch(() => {});
st = await (async () => { for (let i = 0; i < 40; i++) { const x = await state(ADM); if (x.series.status === 'veto') return x; await sleep(150); } return null; })();
ok(st && st.series.status === 'veto' && st.series.turn.team === 'team1' && st.series.turn.act === 'pick', 'veto эхэлсэн: Баг 1 PICK');
ok((await act(P.Hercules, 'server.leave')).s >= 400 && (await act(P.Noecrr, 'server.join', { team: 'T' })).s >= 400, 'veto үед баг түгжигдсэн (гарах/нэгдэх боломжгүй)');
ok((await act(P.Tootooroo, 'series.veto', { map: 'nuke' })).s >= 400, 'Баг 2-ын ахлагч Баг 1-ийн ээлжинд сонгож чадахгүй');
ok((await act(P.BaykaMy, 'series.veto', { map: 'nuke' })).s >= 400, 'ахлагч биш гишүүн veto хийж чадахгүй');
const C = await page(P.BaDU, { width: 1440, height: 900 }, 'captain');
await C.goto(ORIGIN + '/#server'); await C.waitForSelector('.tr-turn.mine', { timeout: 15000 });
ok((await C.$$('[data-action="tr-veto"]')).length === 7 && await C.$eval('.tr-turn', e => /Таны ээлж/.test(e.textContent) && /PICK/.test(e.textContent)), 'ахлагчид 7 map дээр PICK товч, «Таны ээлж»');
if (SHOTS) await C.screenshot({ path: SHOTS + '/s2-desktop-captain-turn.png', fullPage: true });
await C.click('[data-action="tr-veto"][data-map="mirage"]'); await C.waitForSelector('.modal'); await C.click('.modal .btn.primary');
await C.waitForFunction(() => !document.querySelector('.tr-turn.mine'), null, { timeout: 10000 });
ok((await state(ADM)).series.veto[0].map === 'mirage', 'UI-аас Mirage PICK (Баг 1)');
ok((await act(P.Tootooroo, 'series.veto', { map: 'inferno' })).s === 200, 'Баг 2 ахлагч: Inferno PICK');
for (const [u, m] of [[P.BaDU, 'nuke'], [P.Tootooroo, 'cache'], [P.BaDU, 'anubis']]) ok((await act(u, 'series.veto', { map: m })).s === 200, `${u.nick} BAN ${m}`);
if (SHOTS) { await D.reload(); await D.waitForSelector('.tr-pool'); await D.waitForTimeout(300); await D.screenshot({ path: SHOTS + '/s3-desktop-veto-progress.png', fullPage: true }); }
ok((await act(ADM, 'series.veto', { map: 'dust2' })).s === 200, 'admin ахлагчийн өмнөөс сонгож болно (Dust2 BAN)');
st = await state(ADM);
ok(st.series.status === 'ready' && JSON.stringify(st.series.maps.map(m => m.map)) === '["mirage","inferno","ancient"]' && st.series.maps[2].by === 'decider', 'veto дууссан: Mirage, Inferno, Ancient (decider)');
await D.reload(); await D.waitForSelector('.tr-mrow');
const mrows = await D.$$eval('.tr-mrow', e => e.map(x => x.textContent.replace(/\s+/g, ' ')));
ok(mrows.length === 3 && /MAP 1.*Mirage.*Team BaDU.*Knife/.test(mrows[0]) && /MAP 2.*Inferno.*Team DUKK.*солино/.test(mrows[1]) && /MAP 3.*Ancient.*Decider.*Knife/.test(mrows[2]), 'map-ууд: Map1 Mirage (knife), Map2 Inferno (тал солино), Map3 Ancient decider (knife)');
ok(!!(await D.$('[data-action="tr-load"]:not([disabled])')), 'admin: «Серверт ачаалах» идэвхтэй');
if (SHOTS) await D.screenshot({ path: SHOTS + '/s4-desktop-veto-done.png', fullPage: true });
ok((await act(ADM, 'series.veto_undo')).s === 200 && (await state(ADM)).series.status === 'veto', 'admin: сүүлийн veto буцаах');
ok((await act(ADM, 'series.veto', { map: 'dust2' })).s === 200, 'дахин сонгосон');

console.log('\n== серверт явж буй / дууссан (agent heartbeat, simulated)');
const sid = (await state(ADM)).series.id;
const hb = (series) => fetch(B + '/server/agent/heartbeat', { method: 'POST', headers: { authorization: 'Bearer ' + SECRET, 'content-type': 'application/json' }, body: JSON.stringify({ online: true, map: 'de_inferno', phase: 'live', players: [], matchzy: true, agentVersion: '1.6.0', series }) });
await hb({ id: sid, idx: 1, phase: 'live', live: { score1: 7, score2: 5 }, results: [{ idx: 0, map: 'mirage', winner: 'team1', score1: 13, score2: 9, team1Start: 'T', ref: 'matchzy:123450:0' }] });
st = await state(ADM);
ok(st.series.status === 'live' && st.series.results.length === 1 && st.series.live.score1 === 7, 'agent-ийн явц → сайт: LIVE, Map 1 дүн, Map 2 оноо');
ok((await hb({ id: sid, idx: 1, phase: 'finished', winner: 'team1', results: [{ idx: 0, map: 'mirage', winner: 'team1', score1: 13, score2: 9 }] })).ok && (await state(ADM)).series.status === 'live', 'agent «finished» гэсэн ч 1 хожилтой BO3-ыг сайт дуусгахгүй (өөрөө дахин тооцно)');
await hb({ id: sid, idx: 1, phase: 'live', live: { score1: 7, score2: 5 }, results: [{ idx: 0, map: 'mirage', winner: 'team1', score1: 13, score2: 9, team1Start: 'T', ref: 'matchzy:123450:0' }] });
await D.reload(); await D.waitForSelector('.tr-mrow');
ok(await D.$eval('.tr-card', e => /Team BaDU WIN 13-9/.test(e.textContent) && /● LIVE Team BaDU 7 : 5 Team DUKK/.test(e.textContent) && /1 : 0/.test(e.textContent)), 'UI: «Mirage — Team BaDU WIN 13-9», Map 2 LIVE 7:5, цуврал 1:0');
ok(!!(await D.$('.tr-team .tr-locked')), 'тоглолтын үед баг түгжигдсэн');
if (SHOTS) await D.screenshot({ path: SHOTS + '/s7-desktop-live.png', fullPage: true });
await hb({ id: sid, idx: 1, phase: 'finished', winner: 'team1', results: [{ idx: 0, map: 'mirage', winner: 'team1', score1: 13, score2: 9, ref: 'matchzy:123450:0' }, { idx: 1, map: 'inferno', winner: 'team1', score1: 13, score2: 11, ref: 'matchzy:123451:0' }] });
st = await state(ADM);
ok(st.series.status === 'finished' && st.series.winner === 'team1', 'цуврал дууссан: Team BaDU 2-0');
const hist = ((await (await fetch(PG + '/__dump')).json()).berx_series || []);
ok(hist.length === 1 && hist[0].winner === 'team1' && hist[0].score1 === 2 && hist[0].team1_name === 'Team BaDU', 'тоглолтын түүхэд хадгалагдсан (berx_series)');
await D.reload(); await D.waitForSelector('.tr-winner');
ok(await D.$eval('.tr-winner', e => /Team BaDU/.test(e.textContent) && /WIN 2-0/.test(e.textContent)), 'UI: 🏆 Team BaDU WIN 2-0');
if (SHOTS) await D.screenshot({ path: SHOTS + '/s8-desktop-finished.png', fullPage: true });

console.log('\n== AIM MAP таб / mobile');
await D.click('[data-action="srv-tab"][data-tab="aim"]'); await D.waitForSelector('.aim-form, .tr-teams');
ok(!(await D.$('.tr-card')) && await D.$eval('.page', e => /Багууд/.test(e.textContent)), 'AIM MAP таб: AIM тохиргоо + багууд');
if (SHOTS) await D.screenshot({ path: SHOTS + '/s5-desktop-aim-tab.png', fullPage: true });
const M = await page(P.Tootooroo, { width: 390, height: 844 }, 'mobile');
await M.goto(ORIGIN + '/#server'); await M.waitForSelector('.tr-card');
ok(await M.evaluate(() => document.documentElement.scrollWidth <= 390), 'mobile 390: хэвтээ scroll алга');
if (SHOTS) await M.screenshot({ path: SHOTS + '/s6-mobile-server.png', fullPage: true });
ok((await act(ADM, 'series.cancel')).s === 200 && (await state(ADM)).series.status === 'setup' && (await act(P.Hercules, 'server.leave')).s === 200, '«Шинэ цуврал» → баг дахин нээгдэнэ');
ok((await act(NOSTEAM, 'server.join', { team: 'CT' })).s >= 400, 'Steam-гүй хүн багт орохгүй');

ok(errors.length === 0, 'console/page алдаа алга' + (errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''));
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); for (const p of procs) p.kill();
process.exit(fail ? 1 : 0);
