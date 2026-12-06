// BERX TOURNAMENT end-to-end: сайт (veto) → agent → (хуурамч) CS2/MatchZy → map бүрийн дүн → дараагийн map → цуврал дуусах → түүх
//   node tests/server/series-e2e.mjs
import { spawn } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path'; import net from 'net';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 10000, step = 250) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) { /* retry */ } await sleep(step); } return null; };
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const procs = []; const run = (args, env, logf) => { const p = spawn('node', args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); const w = fs.createWriteStream(logf); p.stdout.pipe(w); p.stderr.pipe(w); procs.push(p); return p; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'berx-series-e2e-'));
const SECRET = 'series-e2e-secret-' + 'q'.repeat(24), RCON_PW = 'rconSeries';
const CS2 = path.join(tmp, 'steamcmd', 'steamapps', 'common', 'Counter-Strike Global Offensive');
fs.mkdirSync(path.join(CS2, 'game', 'csgo', 'cfg', 'MatchZy'), { recursive: true }); fs.mkdirSync(path.join(CS2, 'game', 'csgo', 'maps'), { recursive: true });
for (const m of ['mirage', 'dust2', 'inferno', 'nuke', 'ancient', 'anubis', 'cache']) fs.writeFileSync(path.join(CS2, 'game', 'csgo', 'maps', `de_${m}.vpk`), 'x');
fs.writeFileSync(path.join(CS2, 'game', 'csgo', 'cfg', 'MatchZy', 'config.cfg'), 'matchzy_autostart_mode 1\n');
const [pgPort, sitePort, rconPort, ctlPort, evPort] = [await freePort(), await freePort(), await freePort(), await freePort(), await freePort()];
run([path.join(ROOT, 'tests/skins/fake-supabase.js'), pgPort], {}, path.join(tmp, 'pg.log'));
run([path.join(ROOT, 'tests/server/fake-cs2.js'), rconPort, RCON_PW, path.join(tmp, 'rcon.log'), ctlPort, CS2, '500'], {}, path.join(tmp, 'cs2.out'));
run([path.join(ROOT, 'server/server.js')], { PORT: sitePort, SUPABASE_URL: `http://127.0.0.1:${pgPort}`, SUPABASE_SECRET_KEY: 'sb_secret_TESTKEY123', SESSION_SECRET: 'series_e2e_session_secret_series_e2e',
  ADMIN_LOGINS: 'a@berx.mn', SERVER_AGENT_SECRET: SECRET }, path.join(tmp, 'site.log'));
const B = `http://127.0.0.1:${sitePort}/api`, PG = `http://127.0.0.1:${pgPort}`, CTL = `http://127.0.0.1:${ctlPort}`;
await until(() => fetch(B + '/health').then(r => r.ok), 10000);
const cs2 = () => fetch(CTL + '/state').then(r => r.json());
const reg = async (nick, login, sid) => {
  const r = await fetch(B + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nick, login, password: 'secret1' }) });
  const c = r.headers.get('set-cookie').split(';')[0]; const id = (await (await fetch(PG + '/__dump')).json()).users.find(x => x.login === login).id;
  if (sid) await fetch(`${PG}/__patch?t=users&k=id&v=${id}`, { method: 'POST', body: JSON.stringify({ steam_id: sid }) });
  return { c, id, nick, sid };
};
const act = (u, type, payload = {}) => fetch(B + '/action', { method: 'POST', headers: { cookie: u.c, 'content-type': 'application/json' }, body: JSON.stringify({ type, payload }) }).then(async r => ({ s: r.status, j: await r.json() }));
const get = (u) => fetch(B + '/server/state', { headers: { cookie: u.c } }).then(r => r.json());
const cmdDone = (u, type) => until(async () => { const c = (await get(u)).commands.find(x => x.type === type); return c && ['done', 'failed'].includes(c.status) ? c : null; }, 30000);
const S = (n) => (76561198000000000n + BigInt(n)).toString();
const ADM = await reg('DUKK', 'a@berx.mn', S(1)), BADU = await reg('BaDU', 'b@berx.mn', S(2)), TOO = await reg('Tootooroo', 't@berx.mn', S(3)), HER = await reg('Hercules', 'h@berx.mn', S(4));
const OUT = await reg('Outsider', 'o@berx.mn', S(9));

// agent
fs.writeFileSync(path.join(tmp, 'agent.env'), `BERX_URL=http://127.0.0.1:${sitePort}\nSERVER_AGENT_SECRET=${SECRET}\nRCON_HOST=127.0.0.1\nRCON_PORT=${rconPort}\nRCON_PASSWORD=${RCON_PW}\nEVENTS_PORT=${evPort}\nPOLL_MS=1000\nCS2_DIR=${CS2}\n`);
run([path.join(ROOT, 'agent/berx-agent.js')], { BERX_AGENT_ENV: path.join(tmp, 'agent.env'), BERX_ARENA_STATE: path.join(tmp, 'arena.json'), BERX_MATCHES_STATE: path.join(tmp, 'matches.json'),
  BERX_SERIES_STATE: path.join(tmp, 'series.json'), SERIES_NEXT_MAP_MS: '800', SERIES_END_KICK_MS: '800' }, path.join(tmp, 'agent.log'));
ok(!!await until(async () => { const x = await get(ADM); return x.online && x.server.matchzy; }, 20000), 'agent online, MatchZy');
ok(!!await until(async () => (await (await fetch(CTL + '/mz', { method: 'POST', body: '{"event":"noop"}' })).json()).status === 200, 10000), 'MatchZy event URL тохирсон (agent event хүлээн авна)');

console.log('\n== баг + veto (BO3)');
for (const [u, t] of [[BADU, 'CT'], [HER, 'CT'], [TOO, 'T'], [ADM, 'T']]) { await act(u, 'server.join', { team: t }); await sleep(3); }
await act(ADM, 'series.setup', { format: 'bo3' });
await act(ADM, 'series.veto_start');
for (const [u, m] of [[BADU, 'mirage'], [TOO, 'inferno'], [BADU, 'nuke'], [TOO, 'cache'], [BADU, 'anubis'], [TOO, 'dust2']]) { const r = await act(u, 'series.veto', { map: m }); if (r.s !== 200) console.log(r.j); }
let st = await get(ADM);
ok(st.series.status === 'ready' && st.series.maps.map(m => m.map).join() === 'mirage,inferno,ancient', 'veto: Mirage, Inferno, Ancient');
ok((await act(BADU, 'server.cmd', { type: 'series_load', args: { id: st.series.id } })).s >= 400, 'энгийн гишүүн серверт ачаалж чадахгүй');
ok((await act(ADM, 'server.cmd', { type: 'series_load', args: { id: '00000000-0000-4000-8000-000000000000' } })).s >= 400, 'буруу цувралын ID татгалзана');

console.log('\n== Map 1: Mirage (knife)');
ok((await act(ADM, 'server.cmd', { type: 'series_load', args: { id: st.series.id } })).s === 200, 'admin: Серверт ачаалах');
let done = await cmdDone(ADM, 'series_load');
ok(done && done.status === 'done', 'agent: series_load done ' + (done && done.output));
let c = await until(async () => { const x = await cs2(); return x.loadmatch.length === 1 ? x : null; }, 10000);
const cfg1 = c && c.loadmatch[0];
ok(cfg1 && cfg1.maplist[0] === 'de_mirage' && cfg1.map_sides[0] === 'knife' && c.map === 'de_mirage', 'MatchZy: Mirage, knife');
ok(cfg1 && Object.keys(cfg1.team1.players).sort().join() === [S(2), S(4)].sort().join() && Object.keys(cfg1.team2.players).sort().join() === [S(1), S(3)].sort().join() && !JSON.stringify(cfg1).includes(S(9)),
  'зөвхөн багийн 4 тоглогчийн SteamID (гаднын хүн config-д алга → MatchZy оруулахгүй)');
ok(cfg1 && cfg1.team1.name === 'Team BaDU' && cfg1.team2.name === 'Team Tootooroo', 'багийн нэр: Team BaDU vs Team Tootooroo');
ok(c.alltalk === '1', 'warmup: бүгд бие биенээ сонсоно (sv_alltalk 1)');
st = await until(async () => { const x = await get(ADM); return x.series.status === 'live' ? x : null; }, 8000);
ok(!!st && st.series.idx === 0 && st.series.phase === 'warmup', 'сайт: цуврал LIVE, Map 1 warmup');
const mid = (i) => String(cfg1.matchid - (cfg1.matchid % 10) + i);
const mz = (e) => fetch(CTL + '/mz', { method: 'POST', body: JSON.stringify(e) });
const pl = (sid, name) => ({ steamid: sid, name, stats: { kills: 10, deaths: 8, assists: 2, headshot_kills: 4, damage: 1500, mvp: 2, rounds_played: 22 } });
const teams = (s1, s2) => ({ team1: { name: 'Team BaDU', score: s1, players: [pl(S(2), 'BaDU'), pl(S(4), 'Hercules')] }, team2: { name: 'Team Tootooroo', score: s2, players: [pl(S(1), 'DUKK'), pl(S(3), 'Tootooroo')] } });
await mz({ event: 'going_live', matchid: mid(0), map_number: 0 });
ok(!!await until(async () => (await cs2()).alltalk === '0', 5000), 'live: зөвхөн багийнхан (sv_alltalk 0)');
await mz({ event: 'round_end', matchid: mid(0), map_number: 0, round_number: 1, winner: { side: '3', team: 'team2' }, ...teams(0, 1) });
ok(!!await until(async () => { const x = await get(ADM); return x.series.phase === 'live' && x.series.live && x.series.live.score2 === 1; }, 6000), 'сайт: LIVE оноо 0 : 1');
await mz({ event: 'map_result', matchid: mid(0), map_number: 0, winner: { side: '2', team: 'team1' }, ...teams(13, 9) });
st = await until(async () => { const x = await get(ADM); return x.series.results.length === 1 ? x : null; }, 8000);
ok(st && st.series.results[0].winner === 'team1' && st.series.results[0].score1 === 13 && st.series.results[0].score2 === 9, 'сайт: Map 1 Mirage — Team BaDU WIN 13-9');

console.log('\n== Map 2: Inferno (тал солино) — автоматаар');
c = await until(async () => { const x = await cs2(); return x.loadmatch.length === 2 ? x : null; }, 10000);
ok(c && c.loadmatch[1].maplist[0] === 'de_inferno' && c.loadmatch[1].map_sides[0] === 'team1_ct' && c.map === 'de_inferno', 'Map 2 автоматаар ачаалагдсан: Inferno, Баг 1 Map1-д T байсан → CT-ээс эхэлнэ');
await mz({ event: 'going_live', matchid: mid(1), map_number: 0 });
await mz({ event: 'map_result', matchid: mid(1), map_number: 0, winner: { side: '2', team: 'team2' }, ...teams(11, 13) });
c = await until(async () => { const x = await cs2(); return x.loadmatch.length === 3 ? x : null; }, 10000);
ok(c && c.loadmatch[2].maplist[0] === 'de_ancient' && c.loadmatch[2].map_sides[0] === 'knife', 'Map 3 decider: Ancient, knife');
st = await get(ADM);
ok(st.series.results.length === 2 && st.series.status === 'live', 'сайт: 1 : 1, цуврал үргэлжилж байна');

console.log('\n== Map 3 → цуврал дуусах');
await fetch(CTL + '/set-players', { method: 'POST', body: JSON.stringify([{ userid: 3, name: 'BaDU', steamid64: S(2) }, { userid: 4, name: 'Tootooroo', steamid64: S(3) }]) });
await fetch(CTL + '/real-status?on=1');
await mz({ event: 'going_live', matchid: mid(2), map_number: 0 });
await mz({ event: 'map_result', matchid: mid(2), map_number: 0, winner: { side: '3', team: 'team2' }, ...teams(8, 13) });
st = await until(async () => { const x = await get(ADM); return x.series.status === 'finished' ? x : null; }, 10000);
ok(st && st.series.winner === 'team2' && st.series.results.length === 3, 'сайт: цуврал дууссан — Team Tootooroo WIN 2-1');
c = await until(async () => { const x = await cs2(); return x.kicked.length >= 2 ? x : null; }, 8000);
ok(!!c && c.says.some(x => /Team Tootooroo WIN 2-1/.test(x)), 'дууссаны дараа чатад зарлаад тоглогчдыг серверээс гаргасан');
ok((await cs2()).loadmatch.length === 3, 'дууссаны дараа дахин map ачаалаагүй');

console.log('\n== тоглолтын түүх');
const dump = await (await fetch(PG + '/__dump')).json();
const hist = (dump.berx_series || [])[0];
ok(hist && hist.winner === 'team2' && hist.score1 === 1 && hist.score2 === 2 && hist.maps.length === 3 && hist.maps[0].ref === `matchzy:${mid(0)}:0`, 'berx_series: цувралын түүх хадгалагдсан (map бүрийн дүн, ref)');
const comp = (dump.berx_matches || []).filter(m => m.mode === 'competitive');
ok(comp.length === 3 && comp.every(m => /^matchzy:\d+:0$/.test(m.external_ref)) && comp.map(m => m.map).sort().join() === 'de_ancient,de_inferno,de_mirage', 'map бүр berx_matches-д тусдаа тоглолтоор, зөв map нэртэй (Mirage, Inferno, Ancient)');
const mh = await (await fetch(B + '/berx/matches?limit=20', { headers: { cookie: BADU.c } })).json();
ok(mh.series.length === 1 && mh.series[0].team2 === 'Team Tootooroo' && mh.series[0].won === false && mh.series[0].maps.every(m => m.matchId), 'BaDU-ийн түүх: цуврал (хожигдсон), map бүр тоглолттойгоо холбоотой');
ok(mh.items.filter(x => x.series).length === 3 && mh.items.find(x => x.series && x.series.mapNo === 1).map === 'de_mirage', 'map бүрийн мөрөнд «BO3 · Map N»');
const mo = await (await fetch(B + '/berx/matches?limit=20', { headers: { cookie: OUT.c } })).json();
ok(mo.series.length === 0, 'оролцоогүй хүний түүхэнд цуврал харагдахгүй');
ok((await act(ADM, 'series.cancel')).s === 200 && (await get(ADM)).series.status === 'setup', '«Шинэ цуврал» → setup, баг нээгдсэн');

const logs = fs.readFileSync(path.join(tmp, 'agent.log'), 'utf8');
ok(!logs.includes(RCON_PW) && !logs.includes(SECRET), 'agent log-д нууц алга');
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) console.log(logs.split('\n').slice(-30).join('\n'));
for (const p of procs) p.kill();
process.exit(fail ? 1 : 0);
