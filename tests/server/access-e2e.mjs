// Серверийн хандалт end-to-end: жинхэнэ сайт + жинхэнэ BERX Agent + хуурамч CS2 (жинхэнэ status формат) + хуурамч Supabase + хуурамч FACEIT
//   Бүх зүйл СИМУЛЯЦИ — бодит MatchZy/FACEIT дээр туршаагүй.   node tests/server/access-e2e.mjs
import { spawn } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path'; import net from 'net'; import http from 'http';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const used = new Set();
const freePort = async () => { for (;;) { const p = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const x = s.address().port; s.close(() => r(x)); }); }); if (!used.has(p)) { used.add(p); return p; } } };
const until = async (f, ms, step = 300) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await f(); if (v) return v; } catch (e) { /* retry */ } await sleep(step); } return null; };
const procs = new Set(); const run = (args, env, logf) => { const p = spawn('node', args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); const w = fs.createWriteStream(logf, { flags: 'a' }); p.stdout.pipe(w); p.stderr.pipe(w); procs.add(p); p.on('exit', () => procs.delete(p)); return p; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'berx-access-e2e-'));
const SECRET = 'access-agent-secret-' + 'q'.repeat(24), RCON_PW = 'rconAccess';
const CS2 = path.join(tmp, 'cs2');
const MZ = path.join(CS2, 'game', 'csgo', 'cfg', 'MatchZy'); fs.mkdirSync(MZ, { recursive: true }); fs.mkdirSync(path.join(CS2, 'game', 'csgo', 'maps'), { recursive: true });
for (const m of ['mirage', 'dust2', 'inferno', 'nuke', 'ancient', 'anubis', 'cache']) fs.writeFileSync(path.join(CS2, 'game', 'csgo', 'maps', `de_${m}.vpk`), 'x');
fs.writeFileSync(path.join(MZ, 'config.cfg'), 'matchzy_autostart_mode 1\nmatchzy_whitelist_enabled_default false\n');
fs.writeFileSync(path.join(MZ, 'whitelist.cfg'), 'Steamid1\nSteamid2\n');
const S = (n) => (76561198000000000n + BigInt(n)).toString();

// Хуурамч FACEIT Data API: S(2) — идэвхтэй cheat ban; S(3) — toxicity ban (блоклохгүй); S(4) — API алдаа; бусад — данс байхгүй
const faceitPort = await freePort(); let faceitCalls = 0;
http.createServer((req, res) => {
  faceitCalls++;
  const u = new URL(req.url, 'http://x'); const j = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.headers.authorization !== 'Bearer test-faceit-key') return j(401, { errors: [] });
  if (u.pathname === '/players') { const sid = u.searchParams.get('game_player_id'); if (sid === S(4)) return j(503, {}); if ([S(2), S(3)].includes(sid)) return j(200, { player_id: 'fp-' + sid, nickname: 'fc' + sid.slice(-2) }); return j(404, {}); }
  const m = u.pathname.match(/^\/players\/fp-(\d+)\/bans$/);
  if (m) return j(200, { items: m[1] === S(2) ? [{ nickname: 'fc', type: 'cheating', reason: 'Anti-cheat detection', game: 'cs2', starts_at: '2026-11-01T00:00:00Z', ends_at: null }] : [{ type: 'toxicity', reason: 'Verbal abuse', ends_at: null }] });
  j(404, {});
}).listen(faceitPort, '127.0.0.1');

const [pgPort, sitePort, rconPort, ctlPort, evPort] = [await freePort(), await freePort(), await freePort(), await freePort(), await freePort()];
const rconLog = path.join(tmp, 'rcon.log'); fs.writeFileSync(rconLog, '');
run([path.join(ROOT, 'tests/skins/fake-supabase.js'), pgPort], {}, path.join(tmp, 'pg.log'));
run([path.join(ROOT, 'tests/server/fake-cs2.js'), rconPort, RCON_PW, rconLog, ctlPort, CS2, '1500'], { FAKE_GUARD: '1' }, path.join(tmp, 'cs2.out'));
run([path.join(ROOT, 'server/server.js')], { PORT: sitePort, SUPABASE_URL: `http://127.0.0.1:${pgPort}`, SUPABASE_SECRET_KEY: 'sb_secret_TESTKEY123', SESSION_SECRET: 'access_session_secret_access_session',
  ADMIN_LOGINS: 'a@berx.mn', SERVER_AGENT_SECRET: SECRET, FACEIT_API_KEY: 'test-faceit-key', FACEIT_API_BASE: `http://127.0.0.1:${faceitPort}` }, path.join(tmp, 'site.log'));
const B = `http://127.0.0.1:${sitePort}/api`, PG = `http://127.0.0.1:${pgPort}`, CTL = `http://127.0.0.1:${ctlPort}`;
await until(() => fetch(B + '/health').then(r => r.ok), 10000);
const reg = async (nick, login, sid) => {
  const r = await fetch(B + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nick, login, password: 'secret1' }) });
  const c = r.headers.get('set-cookie').split(';')[0]; const all = await (await fetch(PG + '/__dump')).json(); const id = all.users.find(x => x.login === login).id;
  if (sid) await fetch(`${PG}/__patch?t=users&k=id&v=${id}`, { method: 'POST', body: JSON.stringify({ steam_id: sid }) });
  return { c, id, sid, nick };
};
const A = await reg('DOK', 'a@berx.mn', S(1)), K = await reg('Kaze', 'k@berx.mn', S(2)), T = await reg('Tuya', 't@berx.mn', S(3)), E = await reg('Errr', 'e@berx.mn', S(4));
await reg('NoSteam', 'n@berx.mn', null);
const act = (u, type, payload) => fetch(B + '/action', { method: 'POST', headers: { cookie: u.c, 'content-type': 'application/json' }, body: JSON.stringify({ type, payload }) }).then(async r => ({ s: r.status, j: await r.json() }));
const srv = (u) => fetch(B + '/server/state', { headers: { cookie: u.c } }).then(r => r.json());
const ctl = () => fetch(CTL + '/state').then(r => r.json());
const players = (list) => fetch(CTL + '/set-players', { method: 'POST', body: JSON.stringify(list) });
const rconCmds = () => fs.readFileSync(rconLog, 'utf8');
const wl = () => { try { return fs.readFileSync(path.join(MZ, 'whitelist.cfg'), 'utf8'); } catch (e) { return ''; } };
const agentLog = path.join(tmp, 'agent.log');
const alog = () => fs.readFileSync(agentLog, 'utf8');
const P = (uid, n, name) => ({ userid: uid, name, steamid64: S(n), team: 2 });

await fetch(CTL + '/real-status?on=1');
await players([P(2, 1, 'DOK'), P(3, 2, 'Kaze'), P(4, 9, 'Stranger')]);
fs.writeFileSync(path.join(tmp, 'agent.env'), `BERX_URL=http://127.0.0.1:${sitePort}\nSERVER_AGENT_SECRET=${SECRET}\nRCON_HOST=127.0.0.1\nRCON_PORT=${rconPort}\nRCON_PASSWORD=${RCON_PW}\nEVENTS_PORT=${evPort}\nPOLL_MS=1000\nCS2_DIR=${CS2}\n`);
run([path.join(ROOT, 'agent/berx-agent.js')], { BERX_AGENT_ENV: path.join(tmp, 'agent.env'), BERX_ARENA_STATE: path.join(tmp, 'arena.json'), BERX_MATCHES_STATE: path.join(tmp, 'matches.json'), ARENA_VERIFY_MS: '5000' }, agentLog);

console.log('\n== анхдагч: 🔒 Хаалттай (зөвхөн admin)');
let st = await until(async () => { const x = await srv(A); return x.online && x.access ? x : null; }, 25000);
ok(st && st.access && st.access.mode === 'closed' && st.access.faceit === false && st.access.registered === 4 && st.access.unlinked === 1 && st.access.allowed === 1, 'admin: горим Хаалттай (анхдагч), 4 Steam холбосон, орж болох 1 (admin)');
ok((await srv(K)).access === undefined && (await srv(K)).serverMode.mode === 'closed' && (await srv(K)).serverMode.canJoin === false && (await srv(A)).serverMode.canJoin === true, 'гишүүнд: «Сервер хаалттай» (холбогдох товч идэвхгүй), admin орж чадна');
const closed = await until(() => /matchzy_whitelist_enabled_default true/.test(rconCmds()) && wl().includes(S(1)) ? true : null, 20000);
ok(closed && wl().split('\n').filter(l => /^7656/.test(l)).join(',') === S(1), 'whitelist.cfg = зөвхөн admin (DOK)');
ok(fs.readFileSync(path.join(MZ, 'whitelist.cfg.berx-original'), 'utf8') === 'Steamid1\nSteamid2\n', 'анхны whitelist.cfg backup');
let c0 = await until(async () => { const c = await ctl(); return c.kicked.includes('3') && c.kicked.includes('4') ? c : null; }, 20000);
ok(c0 && c0.players.length === 1 && c0.players[0].name === 'DOK', 'хаалттай: гишүүн Kaze, танихгүй Stranger хоёуланг гаргасан, admin үлдсэн');
ok(!/✖/.test(alog()), 'agent log-д "✖" (launcher Error) гараагүй');

console.log('\n== эрх');
ok((await act(K, 'server.access', { mode: 'casual' })).s === 403, 'admin биш горим сольж чадахгүй → 403');
ok((await act(A, 'server.access', { mode: 'party' })).s >= 400, 'буруу горим татгалзана');

console.log('\n== 🎮 Энгийн тоглолт');
ok((await act(A, 'server.access', { mode: 'casual' })).s === 200, 'admin: Энгийн тоглолт нээлээ');
ok(await until(() => wl().split('\n').filter(l => /^7656/.test(l)).sort().join(',') === [S(1), S(2), S(3), S(4)].sort().join(',') ? true : null, 20000), 'whitelist.cfg = Steam холбосон 4 гишүүн (холбоогүй / танихгүй хүн байхгүй)');
ok((await srv(K)).serverMode.canJoin === true, 'гишүүн одоо серверт холбогдож чадна');
await players([...(await ctl()).players, P(5, 2, 'Kaze'), P(6, 8, 'Stranger')]);   // өөр танихгүй хүн (агентын 30с kick cooldown-оос хамааралгүй)
const kicked = await until(async () => { const c = await ctl(); return c.kicked.includes('6') ? c : null; }, 15000);
ok(kicked && !kicked.players.some(p => p.name === 'Stranger') && kicked.players.some(p => p.name === 'Kaze'), 'энгийн: бүртгэлгүй "Stranger"-г гаргасан, гишүүн Kaze тоглоно');
ok(await until(() => /say \[BERX\] Stranger — BERX сайтад бүртгэлгүй/.test(rconCmds()) && /⛔ Stranger серверээс гаргалаа/.test(alog()) ? true : null, 5000), 'чатад шалтгаан + agent log');

console.log('\n== шинэ гишүүн бүртгүүлэв → жагсаалтад автоматаар');
await reg('Newbie', 'nb@berx.mn', S(5));
ok(await until(() => wl().includes(S(5)) ? true : null, 20000), 'шинэ Steam холбосон гишүүн whitelist.cfg-д нэмэгдсэн');

console.log('\n== FACEIT cheat-ban шүүлтүүр');
ok((await act(A, 'server.access', { faceit: true })).s === 200, 'FACEIT шүүлтүүр асаалаа');
st = await until(async () => { const x = await srv(A); return x.access && x.access.checked >= 4 && x.access.checked + 1 >= x.access.registered && x.access.blocked.length === 1 ? x : null; }, 45000, 1000);
ok(st && st.access.blocked[0].nick === 'Kaze' && /Anti-cheat/.test(st.access.blocked[0].reason), 'admin: Kaze — FACEIT идэвхтэй cheat ban (харагдана)');
ok(st && !st.access.blocked.some(b => b.nick === 'Tuya' || b.nick === 'Errr'), 'toxicity ban (Tuya) / FACEIT API алдаа (Errr) → блоклохгүй');
ok(await until(async () => (await ctl()).kicked.includes('5') ? true : null, 20000), 'FACEIT cheat-ban-тай Kaze серверээс гарсан');
ok(await until(() => !wl().includes(S(2)) && wl().includes(S(3)) && wl().includes(S(4)) ? true : null, 15000), 'Kaze whitelist.cfg-ээс хасагдсан, бусад хэвээр');

console.log('\n== 🏆 Тэмцээн (зөвхөн багийн гишүүд)');
await act(A, 'server.access', { faceit: false });
ok((await act(T, 'server.join', { team: 'CT' })).s === 200 && (await act(E, 'server.join', { team: 'T' })).s === 200, 'Tuya → Баг 1, Errr → Баг 2');
ok((await act(A, 'server.access', { mode: 'tournament' })).s === 200, 'admin: Тэмцээний горим');
ok(await until(() => wl().split('\n').filter(l => /^7656/.test(l)).join(',') === S(1) ? true : null, 25000), 'veto-оос ӨМНӨ: whitelist.cfg = зөвхөн admin (багт орсон ч орохгүй)');
ok((await srv(T)).serverMode.canJoin === false && /veto дууссаны дараа/.test((await srv(T)).serverMode.why), 'багийн гишүүнд: «Map veto дууссаны дараа нээгдэнэ»');
await act(A, 'series.setup', { format: 'bo1' }); await act(A, 'series.veto_start', {});
for (const [u, m] of [[T, 'nuke'], [E, 'cache'], [T, 'anubis'], [E, 'dust2'], [T, 'ancient']]) await act(u, 'series.veto', { map: m });
ok((await srv(T)).serverMode.canJoin === false, 'veto дуусаагүй (5/6) — одоо ч орохгүй');
await act(E, 'series.veto', { map: 'inferno' });
ok((await srv(A)).series.status === 'ready', 'veto дууссан (BO1 → Mirage)');
ok(await until(() => wl().split('\n').filter(l => /^7656/.test(l)).sort().join(',') === [S(1), S(3), S(4)].sort().join(',') ? true : null, 25000), 'veto-ийн ДАРАА: whitelist.cfg = admin + хоёр багийн гишүүд (Tuya, Errr)');
ok((await srv(T)).serverMode.canJoin === true && (await srv(K)).serverMode.canJoin === false && /тэмцээний/.test((await srv(K)).serverMode.why), 'багийн гишүүн одоо орж чадна, багт ороогүй гишүүнд «Зөвхөн тэмцээний багийн гишүүд»');
await players([P(2, 1, 'DOK'), P(7, 3, 'Tuya'), P(8, 5, 'Newbie')]);
ok(await until(async () => { const c = await ctl(); return c.kicked.includes('8') && c.players.some(p => p.name === 'Tuya') ? c : null; }, 20000), 'тэмцээн: багт ороогүй гишүүн (Newbie)-г гаргасан, багийн гишүүн үлдсэн');

for (const p of procs) p.kill();
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
