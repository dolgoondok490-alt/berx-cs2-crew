// BERX DEMO end-to-end: (хуурамч) MatchZy → agent → сайтын signed URL → (хуурамч) Supabase Storage → гишүүн татна
//   node tests/server/demos-e2e.mjs
import { spawn } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path'; import net from 'net';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 10000, step = 250) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) { /* retry */ } await sleep(step); } return null; };
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const procs = []; const run = (args, env, logf) => { const p = spawn('node', args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); const w = fs.createWriteStream(logf); p.stdout.pipe(w); p.stderr.pipe(w); procs.push(p); return p; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'berx-demos-'));
const SECRET = 'demos-e2e-secret-' + 'd'.repeat(24), RCON_PW = 'rconDemo';
const CS2 = path.join(tmp, 'cs2'); fs.mkdirSync(path.join(CS2, 'game', 'csgo', 'cfg', 'MatchZy'), { recursive: true }); fs.mkdirSync(path.join(CS2, 'game', 'csgo', 'maps'), { recursive: true });
for (const m of ['mirage', 'dust2', 'inferno', 'nuke', 'ancient', 'anubis', 'cache']) fs.writeFileSync(path.join(CS2, 'game', 'csgo', 'maps', `de_${m}.vpk`), 'x');
const [pgPort, sitePort, rconPort, ctlPort, evPort] = [await freePort(), await freePort(), await freePort(), await freePort(), await freePort()];
run([path.join(ROOT, 'tests/skins/fake-supabase.js'), pgPort], {}, path.join(tmp, 'pg.log'));
run([path.join(ROOT, 'tests/server/fake-cs2.js'), rconPort, RCON_PW, path.join(tmp, 'rcon.log'), ctlPort, CS2, '500'], {}, path.join(tmp, 'cs2.out'));
run([path.join(ROOT, 'server/server.js')], { PORT: sitePort, SUPABASE_URL: `http://127.0.0.1:${pgPort}`, SUPABASE_SECRET_KEY: 'sb_secret_TESTKEY123', SESSION_SECRET: 'demos_e2e_session_secret_demos_e2e',
  ADMIN_LOGINS: 'a@berx.mn', SERVER_AGENT_SECRET: SECRET, DEMO_KEEP_MAX: '2' }, path.join(tmp, 'site.log'));
const B = `http://127.0.0.1:${sitePort}/api`, PG = `http://127.0.0.1:${pgPort}`, CTL = `http://127.0.0.1:${ctlPort}`;
await until(() => fetch(B + '/health').then(r => r.ok), 10000);
const cs2 = () => fetch(CTL + '/state').then(r => r.json());
const reg = async (nick, login, sid) => {
  const r = await fetch(B + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nick, login, password: 'secret1' }) });
  const c = r.headers.get('set-cookie').split(';')[0]; const id = (await (await fetch(PG + '/__dump')).json()).users.find(x => x.login === login).id;
  if (sid) await fetch(`${PG}/__patch?t=users&k=id&v=${id}`, { method: 'POST', body: JSON.stringify({ steam_id: sid }) });
  return { c, id };
};
const ADM = await reg('DUKK', 'a@berx.mn', '76561198000000001'), MEM = await reg('BaDU', 'b@berx.mn', '76561198000000002');
const agentLog = path.join(tmp, 'agent.log'), alog = () => fs.readFileSync(agentLog, 'utf8');
fs.writeFileSync(path.join(tmp, 'agent.env'), `BERX_URL=http://127.0.0.1:${sitePort}\nSERVER_AGENT_SECRET=${SECRET}\nRCON_HOST=127.0.0.1\nRCON_PORT=${rconPort}\nRCON_PASSWORD=${RCON_PW}\nEVENTS_PORT=${evPort}\nPOLL_MS=1000\nCS2_DIR=${CS2}\n`);
run([path.join(ROOT, 'agent/berx-agent.js')], { BERX_AGENT_ENV: path.join(tmp, 'agent.env'), BERX_ARENA_STATE: path.join(tmp, 'arena.json'), BERX_MATCHES_STATE: path.join(tmp, 'matches.json'),
  BERX_SERIES_STATE: path.join(tmp, 'series.json'), BERX_DEMO_QUEUE: path.join(tmp, 'demos-queue') }, agentLog);

console.log('== agent → MatchZy demo хаяг');
const st = await until(async () => { const x = await cs2(); return x.demoUrl ? x : null; }, 20000);
ok(st && /^http:\/\/127\.0\.0\.1:\d+\/demo\/[0-9a-f]{32}$/.test(st.demoUrl), 'MatchZy demo upload URL = зөвхөн 127.0.0.1 agent (token-той): ' + (st && st.demoUrl));
ok((await fetch(st.demoUrl.replace(/[0-9a-f]{32}$/, 'f'.repeat(32)), { method: 'POST', body: 'x' })).status === 404, 'буруу token-оор demo хүлээж авахгүй');
ok((await fetch(B + '/server/agent/demo/sign', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 401, 'agent нууцгүй signed URL авахгүй');

console.log('\n== demo хуулах');
await fetch(PG + '/__insert?t=berx_matches', { method: 'POST', body: JSON.stringify({ id: 'aaaaaaaa-0000-4000-8000-000000000001', external_ref: 'matchzy:123450:0', mode: 'competitive', map: 'de_mirage', score_ct: 13, score_t: 9, started_at: Date.now() - 3600e3, status: 'completed', match_type: 'ranked', player_count: 10 }) });
let r = await (await fetch(CTL + '/demo-upload?match=123450&map=0&size=3000000&name=2026-12-07_123450_de_mirage_TeamA_vs_TeamB.zip')).json();
ok(r.status === 200, 'MatchZy → agent: demo (3MB zip) хүлээн авсан');
let dump = await until(async () => { const d = await (await fetch(PG + '/__dump')).json(); return (d.berx_demos || []).length === 1 ? d : null; }, 15000);
const files = await (await fetch(PG + '/__files')).json();
ok(dump && dump.berx_demos[0].ref === 'matchzy:123450:0' && dump.berx_demos[0].match_id === 'aaaaaaaa-0000-4000-8000-000000000001' && dump.berx_demos[0].size === 3000000, 'berx_demos: тоглолттой холбогдсон, 3,000,000 байт');
ok(Object.values(files).includes(3000000) && Object.keys(files)[0].startsWith('berx-demos/123450_0_'), 'Storage (berx-demos)-д файл бий');
ok(await until(() => /🎬 Demo хуулагдлаа/.test(alog()), 5000) && fs.readdirSync(path.join(tmp, 'demos-queue')).length === 0, 'agent: «Demo хуулагдлаа», дараалал хоосон');

console.log('\n== гишүүн татах');
ok((await fetch(B + '/berx/demos')).status === 401, 'нэвтрээгүй → 401');
const list = await (await fetch(B + '/berx/demos', { headers: { cookie: MEM.c } })).json();
ok(list.installed && list.items.length === 1 && list.items[0].match.map === 'de_mirage' && list.items[0].match.score.join(':') === '13:9', 'жагсаалт: Mirage 13:9');
const dl = await fetch(B + `/berx/demos/${list.items[0].id}/download`, { headers: { cookie: MEM.c }, redirect: 'manual' });
ok(dl.status === 302 && /\/storage\/v1\/object\/sign\/berx-demos\/.+token=/.test(dl.headers.get('location')), 'татах → 302 signed URL (10 мин)');
const file = await fetch(dl.headers.get('location'));
ok(file.ok && (await file.arrayBuffer()).byteLength === 3000000, 'файл бүтнээрээ татагдсан (3,000,000 байт)');
const det = await (await fetch(B + '/berx/matches/aaaaaaaa-0000-4000-8000-000000000001', { headers: { cookie: MEM.c } })).json();
ok(det.demo && det.demo.id === list.items[0].id, 'тоглолтын дэлгэрэнгүйд demo');
ok((await fetch(B + '/berx/demos/00000000-0000-4000-8000-000000000000/download', { headers: { cookie: MEM.c }, redirect: 'manual' })).status === 404, 'байхгүй demo → 404');

console.log('\n== хязгаар');
r = await (await fetch(CTL + '/demo-upload?match=123460&map=0&size=' + (51 * 1024 * 1024))).json();
ok(r.status !== 200 && await until(() => /Demo хэт том/.test(alog()), 8000), '> 50MB demo хуулахгүй (agent тайлбартай log)');
for (const [i, m] of [[1, 123470], [2, 123480]]) { await fetch(CTL + `/demo-upload?match=${m}&map=0&size=${1000 * i}`); await sleep(300); }
dump = await until(async () => { const d = await (await fetch(PG + '/__dump')).json(); return (d.berx_demos || []).length === 2 && d.berx_demos.some(x => x.ref === 'matchzy:123480:0') ? d : null; }, 15000);
const f2 = await (await fetch(PG + '/__files')).json();
ok(dump && !dump.berx_demos.some(x => x.ref === 'matchzy:123450:0') && Object.keys(f2).length === 2, 'хадгалах хязгаар (тест: 2): хамгийн хуучин demo Storage + хүснэгтээс устсан');
ok(!alog().includes(SECRET) && !alog().includes(RCON_PW) && !alog().includes('sb_secret'), 'agent log-д нууц алга');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) console.log(alog().split('\n').slice(-25).join('\n'));
for (const p of procs) p.kill();
process.exit(fail ? 1 : 0);
