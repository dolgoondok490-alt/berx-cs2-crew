// BERX PUSH (PWA утасны мэдэгдэл) end-to-end: захиалга → үйл явдал → (хуурамч) push service → тайлж шалгана
//   node tests/server/push-e2e.mjs
import { spawn } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path'; import net from 'net'; import http from 'http'; import crypto from 'crypto';
import { fileURLToPath } from 'url'; import { createRequire } from 'module';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const wp = require(path.join(ROOT, 'lib/webpush.js'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000, step = 100) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) { /* retry */ } await sleep(step); } return null; };
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const procs = []; const run = (args, env, logf) => { const p = spawn('node', args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); const w = fs.createWriteStream(logf); p.stdout.pipe(w); p.stderr.pipe(w); procs.push(p); return p; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'berx-push-'));
const V = wp.generateVapidKeys();
const [pgPort, sitePort, pushPort] = [await freePort(), await freePort(), await freePort()];
const ENV = { SUPABASE_URL: `http://127.0.0.1:${pgPort}`, SUPABASE_SECRET_KEY: 'sb_secret_TESTKEY123', VAPID_PUBLIC_KEY: V.publicKey, VAPID_PRIVATE_KEY: V.privateKey, VAPID_SUBJECT: 'mailto:test@berx.invalid', PUSH_ALLOW_HTTP: '1' };
run([path.join(ROOT, 'tests/skins/fake-supabase.js'), pgPort], {}, path.join(tmp, 'pg.log'));
run([path.join(ROOT, 'server/server.js')], { PORT: sitePort, ...ENV, SESSION_SECRET: 'push_e2e_session_secret_push_e2e_x', ADMIN_LOGINS: 'a@berx.mn', SERVER_AGENT_SECRET: 'push-e2e-secret-' + 'z'.repeat(24) }, path.join(tmp, 'site.log'));
const B = `http://127.0.0.1:${sitePort}/api`, PG = `http://127.0.0.1:${pgPort}`, PUSH = `http://127.0.0.1:${pushPort}`;

// ---- хуурамч push service (Apple/Google-ийн оронд): VAPID JWT-г шалгаж, хүлээн авагчийн түлхүүрээр тайлна ----
const devices = {};      // name → { priv, pub, auth, status, got: [] }
const vapidPub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: wp.b64u(wp.unb64u(V.publicKey).subarray(1, 33)), y: wp.b64u(wp.unb64u(V.publicKey).subarray(33)) }, format: 'jwk' });
let badAuth = 0;
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks);
  const d = devices[req.url.split('/').pop()];
  if (!d) { res.writeHead(404); return res.end(); }
  const m = String(req.headers.authorization || '').match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  const okSig = m && m[4] === V.publicKey && crypto.verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key: vapidPub, dsaEncoding: 'ieee-p1363' }, wp.unb64u(m[3]))
    && JSON.parse(wp.unb64u(m[2])).aud === PUSH && req.headers['content-encoding'] === 'aes128gcm' && +req.headers.ttl > 0;
  if (!okSig) { badAuth++; res.writeHead(403); return res.end(); }
  if (d.status !== 201) { res.writeHead(d.status); return res.end(); }
  try { d.got.push(JSON.parse(wp.decrypt(body, d.priv, d.pub, d.auth))); } catch (e) { d.got.push({ decryptError: e.message }); }
  res.writeHead(201); res.end();
}).listen(pushPort, '127.0.0.1');
function device(name) {
  const ec = crypto.createECDH('prime256v1'); ec.generateKeys();
  const auth = crypto.randomBytes(16);
  devices[name] = { priv: ec.getPrivateKey(), pub: ec.getPublicKey(), auth, status: 201, got: [] };
  return { endpoint: `${PUSH}/p/${name}`, keys: { p256dh: wp.b64u(ec.getPublicKey()), auth: wp.b64u(auth) } };
}
const got = (name) => devices[name].got;
const clear = () => Object.values(devices).forEach(d => { d.got = []; });

await until(() => fetch(B + '/health').then(r => r.ok), 10000);
const reg = async (nick, login, sid) => {
  const r = await fetch(B + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nick, login, password: 'secret1' }) });
  const c = r.headers.get('set-cookie').split(';')[0]; const id = (await (await fetch(PG + '/__dump')).json()).users.find(x => x.login === login).id;
  if (sid) await fetch(`${PG}/__patch?t=users&k=id&v=${id}`, { method: 'POST', body: JSON.stringify({ steam_id: sid }) });
  return { c, id, nick, sid };
};
const act = (u, type, payload = {}) => fetch(B + '/action', { method: 'POST', headers: { cookie: u.c, 'content-type': 'application/json' }, body: JSON.stringify({ type, payload }) }).then(async r => ({ s: r.status, j: await r.json() }));
const get = (u, p) => fetch(B + p, { headers: u ? { cookie: u.c } : {} }).then(async r => ({ s: r.status, j: await r.json().catch(() => null), t: r }));
const S = (n) => (76561198000000000n + BigInt(n)).toString();
const ADM = await reg('DUKK', 'a@berx.mn', S(1)), BADU = await reg('BaDU', 'b@berx.mn', S(2)), TOO = await reg('Tootooroo', 't@berx.mn', S(3)), HER = await reg('Hercules', 'h@berx.mn', S(4));
const QUIET = await reg('Quiet', 'q@berx.mn', S(5));

console.log('== түлхүүр, захиалга');
let r = await get(null, '/push/key');
ok(r.s === 200 && r.j.publicKey === V.publicKey, 'GET /push/key → зөвхөн PUBLIC түлхүүр (нэвтрээгүй ч)');
const leak = JSON.stringify([r.j, (await get(ADM, '/state')).j, (await get(ADM, '/push/me')).j]) + fs.readFileSync(path.join(ROOT, 'js/services/notify.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
ok(!leak.includes(V.privateKey), 'VAPID хувийн түлхүүр API/frontend-д огт гарахгүй');
ok((await get(null, '/push/me')).s === 401, '/push/me нэвтрэлт шаардана');
r = await get(ADM, '/push/me');
ok(r.s === 200 && r.j.installed === true && r.j.subscribed === false && r.j.devices === 0, 'захиалгагүй төлөв');
for (const [u, n] of [[ADM, 'adm'], [BADU, 'badu'], [TOO, 'too'], [HER, 'her'], [QUIET, 'quiet']]) {
  const sub = device(n); u.sub = sub; r = await act(u, 'push.subscribe', { sub, ua: 'test device' });
  ok(r.s === 200 && r.j.subscribed && r.j.prefs.server === true, `${u.nick}: мэдэгдэл асаалаа`);
}
const herPhone2 = device('her2'); ok((await act(HER, 'push.subscribe', { sub: herPhone2 })).s === 200, 'нэг хүн 2 төхөөрөмж');
ok((await act(BADU, 'push.subscribe', { sub: { endpoint: 'http://evil.example/x', keys: BADU.sub.keys } })).s === 400, 'https биш endpoint татгалзана');
ok((await act(BADU, 'push.subscribe', { sub: { endpoint: 'https://x.example/' + 'a'.repeat(1100), keys: BADU.sub.keys } })).s === 400, 'хэт урт endpoint татгалзана');
ok((await act(BADU, 'push.subscribe', { sub: { endpoint: BADU.sub.endpoint, keys: { p256dh: 'abc', auth: 'x' } } })).s === 400, 'буруу түлхүүр татгалзана');
r = await get(ADM, '/push/me?endpoint=' + encodeURIComponent(ADM.sub.endpoint));
ok(r.j.subscribed === true && r.j.reach && r.j.reach.users === 5 && r.j.reach.devices === 6, 'admin: хүрэх хүрээ 5 хүн / 6 төхөөрөмж');
ok(!(await get(BADU, '/push/me')).j.reach, 'энгийн гишүүнд хүрээ харагдахгүй');
// Бусдын төхөөрөмжийн тохиргоог өөрчилж/цуцалж чадахгүй
ok((await act(BADU, 'push.prefs', { endpoint: TOO.sub.endpoint, prefs: { rank: false } })).s === 400, 'бусдын төхөөрөмжийн тохиргоог өөрчлөх боломжгүй');
await act(BADU, 'push.unsubscribe', { endpoint: TOO.sub.endpoint });
ok((await get(TOO, '/push/me?endpoint=' + encodeURIComponent(TOO.sub.endpoint))).j.subscribed === true, 'бусдын захиалгыг цуцалж чадахгүй');

console.log('\n== туршилт');
r = await act(BADU, 'push.test');
ok(r.s === 200 && r.j.sent === 1, 'push.test → 1 төхөөрөмж');
let g = await until(() => got('badu')[0]);
ok(g && g.title === '🔔 BERX туршилт' && g.url === '#dashboard' && !got('too').length, 'тайлсан payload зөв, бусдад очоогүй (RFC 8291 + VAPID шалгав)');
ok(badAuth === 0, 'push service бүх VAPID гарын үсгийг зөвшөөрсөн');

console.log('\n== сервер нээгдэх (ангиллын тохиргоо)');
ok((await act(QUIET, 'push.prefs', { endpoint: QUIET.sub.endpoint, prefs: { server: false } })).j.prefs.server === false, 'Quiet: «сервер нээгдэх» унтраав');
clear();
await act(ADM, 'server.access', { mode: 'casual' });
await until(() => got('badu').length && got('too').length && got('her').length && got('her2').length, 5000);
ok(got('badu')[0] && got('badu')[0].title.includes('сервер нээгдлээ') && got('badu')[0].url === '#server', 'closed → casual: гишүүдэд «сервер нээгдлээ»');
ok(got('her').length === 1 && got('her2').length === 1, '2 төхөөрөмжтэй хүнд хоёуланд нь');
await sleep(300);
ok(!got('quiet').length, 'унтраасан ангилалд мэдэгдэл очихгүй');
ok(!got('adm').length, 'нээсэн админд өөрт нь очихгүй');
clear(); await act(ADM, 'server.access', { mode: 'casual' }); await sleep(400);
ok(!got('badu').length, 'аль хэдийн нээлттэй → дахин мэдэгдэхгүй');
await act(ADM, 'server.access', { mode: 'closed' });

console.log('\n== тэмцээн');
for (const [u, t] of [[BADU, 'CT'], [HER, 'CT'], [TOO, 'T'], [ADM, 'T']]) { await act(u, 'server.join', { team: t }); await sleep(3); }
await act(ADM, 'series.setup', { format: 'bo1' });
clear();
r = await act(ADM, 'series.veto_start');
ok(r.s === 200, 'veto эхлэв');
await until(() => got('badu').length >= 2 && got('too').length && got('her').length, 5000);
ok(got('her').some(x => /Team BaDU-д орлоо/.test(x.body)) && got('too').some(x => /Team Tootooroo-д орлоо/.test(x.body)), 'багийн гишүүд: «Та Team X-д орлоо»');
ok(got('badu').some(x => x.title === '🗺️ Таны ээлж' && /BAN/.test(x.body)), 'эхний ахлагч (BaDU): «Таны ээлж — BAN»');
ok(!got('quiet').length, 'багт ороогүй хүнд очихгүй');
clear();
await act(BADU, 'series.veto', { map: 'mirage' });
ok(!!await until(() => got('too').find(x => x.title === '🗺️ Таны ээлж')), 'дараагийн ахлагч (Tootooroo)-д ээлж');
ok(!got('badu').some(x => x.title === '🗺️ Таны ээлж'), 'сая сонгосон ахлагчид давхар очихгүй');
for (const [u, m] of [[TOO, 'inferno'], [BADU, 'nuke'], [TOO, 'cache'], [BADU, 'anubis']]) await act(u, 'series.veto', { map: m });
clear();
r = await act(TOO, 'series.veto', { map: 'dust2' });
let st = (await get(ADM, '/server/state')).j.series;
ok(r.s === 200 && st.status === 'ready' && st.maps[0].map === 'ancient', 'veto дууслаа: Ancient');
ok(!!await until(() => got('her').find(x => x.title === '✅ Map veto дууслаа' && /Ancient/.test(x.body))), 'багийн гишүүдэд «Map veto дууслаа: Ancient»');
clear();
ok((await act(ADM, 'server.cmd', { type: 'series_load', args: { id: st.id } })).s === 200, 'admin: серверт ачаалах');
ok(!!await until(() => got('too').find(x => x.title === '🔥 Сервер бэлэн боллоо')) && !!got('adm').find(x => x.title === '🔥 Сервер бэлэн боллоо'), 'багийн бүх гишүүнд «Сервер бэлэн — одоо орно уу»');
ok(!got('quiet').length, 'гаднын хүнд «сервер бэлэн» очихгүй');
clear();
const hb = (series) => fetch(B + '/server/agent/heartbeat', { method: 'POST', headers: { authorization: 'Bearer push-e2e-secret-' + 'z'.repeat(24), 'content-type': 'application/json' }, body: JSON.stringify({ online: true, series }) });
await hb({ id: st.id, idx: 0, phase: 'finished', results: [{ idx: 0, map: 'ancient', winner: 'team2', score1: 9, score2: 13, team1Start: 'CT' }], winner: 'team2' });
g = await until(() => got('badu').find(x => x.title === '🏁 Тэмцээн дууслаа'));
ok(g && g.body === 'Team Tootooroo win 1-0 · Ancient 13-9', 'цуврал дууслаа: «Team Tootooroo win 1-0 · Ancient 13-9» ' + (g ? g.body : ''));
clear(); await hb({ id: st.id, idx: 0, phase: 'finished', results: [{ idx: 0, map: 'ancient', winner: 'team2', score1: 9, score2: 13, team1Start: 'CT' }], winner: 'team2' }); await sleep(400);
ok(!got('badu').length, 'дахин heartbeat → давхар мэдэгдэхгүй');

console.log('\n== rank ахих, шагнал');
Object.assign(process.env, ENV);
const push = require(path.join(ROOT, 'lib/push.js')), rewards = require(path.join(ROOT, 'lib/rewards.js'));
await get(ADM, '/berx/rewards');            // анхдагч шагнал (IMMORTAL → AK-47) үүснэ
await sleep(20);
const ins = (row) => fetch(`${PG}/__insert?t=berx_rating_changes`, { method: 'POST', body: JSON.stringify(row) });
const now = Date.now() + 1000;
await ins({ id: 9001, kind: 'match', match_id: 'm-1', user_id: BADU.id, prev_brp: 1980, new_brp: 2020, created_at: now });     // → HUNTER
await ins({ id: 9002, kind: 'match', match_id: 'm-1', user_id: TOO.id, prev_brp: 2100, new_brp: 2080, created_at: now });     // хэвээр
await ins({ id: 9003, kind: 'match', match_id: 'm-1', user_id: HER.id, prev_brp: 4990, new_brp: 5015, created_at: now });     // → IMMORTAL
clear(); await push.afterRating('m-1');
ok(got('badu')[0] && got('badu')[0].title === '🎖️ HUNTER боллоо!' && /2020/.test(got('badu')[0].body), 'BaDU: «HUNTER боллоо!»');
ok(got('her')[0] && got('her')[0].title === '🎖️ IMMORTAL боллоо!', 'Hercules: «IMMORTAL боллоо!»');
ok(!got('too').length, 'зэрэглэл өөрчлөгдөөгүй хүнд очихгүй');
clear(); await rewards.evaluate();
g = got('her').find(x => x.title === '🎁 Та шагнал хүртлээ!');
ok(g && /AK-47 \| Head Shot/.test(g.body) && g.url === '#rewards', 'IMMORTAL-д анх хүрсэн → «Та шагнал хүртлээ: AK-47 | Head Shot»');
clear(); await rewards.evaluate(); await sleep(200);
ok(!got('her').length, 'шагнал дахин шалгахад давхар мэдэгдэхгүй');
const rw = (await get(ADM, '/berx/rewards')).j.items.find(x => x.status === 'won');
clear(); ok((await act(ADM, 'rewards.deliver', { id: rw.id })).s === 200 && !!await until(() => got('her').find(x => x.title === '🎁 Шагнал олгогдлоо')), 'олгосон гэж тэмдэглэхэд ялагчид мэдэгдэл');
ok((await act(TOO, 'push.prefs', { endpoint: TOO.sub.endpoint, prefs: { rank: false } })).s === 200, 'Tootooroo: rank мэдэгдэл унтраав');
await ins({ id: 9004, kind: 'match', match_id: 'm-2', user_id: TOO.id, prev_brp: 2990, new_brp: 3010, created_at: now });
clear(); await push.afterRating('m-2'); await sleep(200);
ok(!got('too').length, 'rank ангилал унтраалттай → REAPER мэдэгдэл очихгүй');

console.log('\n== админы гараар илгээх');
ok((await act(BADU, 'push.broadcast', { title: 'Hack', body: 'spam' })).s === 403, 'энгийн гишүүн broadcast илгээж чадахгүй (403)');
ok((await act(ADM, 'push.broadcast', { title: '', body: 'x' })).s === 400, 'хоосон гарчиг татгалзана');
clear();
r = await act(ADM, 'push.broadcast', { title: 'Өнөө орой тэмцээн', body: '21:00-д BO3 🔥', url: '#server' });
ok(r.s === 200 && r.j.sent === 6 && r.j.total === 6, 'admin broadcast → 6 төхөөрөмж (бүх ангиллыг унтраасан ч очно) ' + JSON.stringify(r.j));
await until(() => got('quiet').length && got('adm').length, 4000);
ok(got('quiet')[0] && got('quiet')[0].title === '📣 Өнөө орой тэмцээн' && got('quiet')[0].body === '21:00-д BO3 🔥' && got('quiet')[0].url === '#server', 'payload: гарчиг, текст, #server');
const notif = (await (await fetch(PG + '/__dump')).json()).notifications || [];
ok(notif.some(n => /Өнөө орой тэмцээн/.test(n.text)), 'сайтын 🔔 жагсаалтад ч нэмэгдэв');
ok((await act(ADM, 'push.broadcast', { title: 'Дахин', body: 'хэт ойрхон' })).s === 400, '30 секундэд 2 дахь broadcast татгалзана');

console.log('\n== хүчингүй төхөөрөмж');
devices.quiet.status = 410;
await push.sendTo([QUIET.id], { title: 'x', body: 'y' });
const subs = (await (await fetch(PG + '/__dump')).json()).berx_push_subs;
ok(!subs.some(s => s.user_id === QUIET.id), '410 Gone → захиалга автоматаар устав');
ok((await act(HER, 'push.unsubscribe', { endpoint: herPhone2.endpoint })).s === 200 && (await get(HER, '/push/me')).j.devices === 1, 'өөрийн төхөөрөмжийг унтраах');
ok(subs.every(s => !('private' in s) && s.endpoint.startsWith(PUSH)), 'DB-д зөвхөн endpoint + нийтийн түлхүүр');

console.log('\n== хэн суулгасан (admin)');
ok((await act(BADU, 'push.app_open', { platform: 'iPhone' })).s === 200 && (await act(TOO, 'push.app_open', { platform: 'Android' })).s === 200, 'гишүүд аппаасаа нээв (iPhone / Android)');
ok((await act(BADU, 'push.app_open', { platform: '<script>' })).s === 200, 'буруу platform → «Бусад» болгож хадгална');
ok((await get(BADU, '/push/admin')).s === 403, 'энгийн гишүүн жагсаалт харахгүй (403)');
r = await get(ADM, '/push/admin');
const rowOf = (u) => r.j.rows.find(x => x.userId === u.id);
ok(r.s === 200 && r.j.total === 5 && r.j.app === 2, 'admin: 5 гишүүнээс 2 нь апп суулгасан ' + JSON.stringify({ t: r.j.total, a: r.j.app, p: r.j.push }));
ok(rowOf(BADU).app.platform === 'Бусад' && rowOf(TOO).app.platform === 'Android' && !rowOf(ADM).app, 'платформ зөв (сүүлийнх нь хадгалагдсан), суулгаагүй хүнд —');
ok(rowOf(HER).push && rowOf(HER).push.devices === 1 && rowOf(HER).push.platforms[0] === 'Бусад' && !rowOf(QUIET).push, 'мэдэгдэл асаасан төхөөрөмжийн тоо');
ok(rowOf(ADM).push && rowOf(ADM).push.platforms[0] === 'Бусад', 'UA-аас зөвхөн төхөөрөмжийн төрөл');
const dumped = JSON.stringify((await (await fetch(PG + '/__dump')).json()).server_state.find(x => x.id === 'app_installs'));
ok(!/script|Mozilla|127\.0\.0\.1/.test(dumped), 'app_installs-д UA/IP хадгалахгүй');

console.log('\n== VAPID тохируулаагүй үед');
const site2 = await freePort();
run([path.join(ROOT, 'server/server.js')], { PORT: site2, SUPABASE_URL: ENV.SUPABASE_URL, SUPABASE_SECRET_KEY: ENV.SUPABASE_SECRET_KEY, SESSION_SECRET: 'push_e2e_session_secret_push_e2e_x', ADMIN_LOGINS: 'a@berx.mn', VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '' }, path.join(tmp, 'site2.log'));
await until(() => fetch(`http://127.0.0.1:${site2}/api/health`).then(x => x.ok), 10000);
r = await fetch(`http://127.0.0.1:${site2}/api/push/key`).then(x => x.json());
ok(r.publicKey === null, 'VAPID алга → publicKey null (UI «тохируулаагүй» гэж харуулна)');
r = await fetch(`http://127.0.0.1:${site2}/api/action`, { method: 'POST', headers: { cookie: ADM.c, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'server.access', payload: { mode: 'casual' } }) });
ok(r.status === 200, 'VAPID алга ч сервер нээх үйлдэл хэвийн (мэдэгдэл чимээгүй алгасна)');

console.log(`\n${pass} passed, ${fail} failed`);
for (const p of procs) p.kill('SIGKILL');
process.exit(fail ? 1 : 0);
