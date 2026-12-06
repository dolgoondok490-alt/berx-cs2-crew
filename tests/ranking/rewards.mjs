// BERX ШАГНАЛ — ялагчийг BRP ledger-ээс автоматаар, admin удирдлага, UI
//   PLAYWRIGHT=<module path> [CHROME_PATH=...] [SHOTS=<dir>] node tests/ranking/rewards.mjs
import { spawn } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path'; import net from 'net';
import { fileURLToPath, pathToFileURL } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const procs = []; const run = (args, env, logf) => { const p = spawn('node', args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); const w = fs.createWriteStream(logf); p.stdout.pipe(w); p.stderr.pipe(w); procs.push(p); return p; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'berx-rewards-'));
const SHOTS = process.env.SHOTS || null; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const [pgPort, sitePort] = [await freePort(), await freePort()];
run([path.join(ROOT, 'tests/skins/fake-supabase.js'), pgPort], {}, path.join(tmp, 'pg.log'));
run([path.join(ROOT, 'server/server.js')], { PORT: sitePort, SUPABASE_URL: `http://127.0.0.1:${pgPort}`, SUPABASE_SECRET_KEY: 'sb_secret_TESTKEY123', SESSION_SECRET: 'rewards_session_secret_rewards_session',
  ADMIN_LOGINS: 'a@berx.mn', SERVER_AGENT_SECRET: 'x'.repeat(40) }, path.join(tmp, 'site.log'));
const ORIGIN = `http://127.0.0.1:${sitePort}`, B = ORIGIN + '/api', PG = `http://127.0.0.1:${pgPort}`;
for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/health')).ok) break; } catch (e) { /* wait */ } await sleep(150); }
const reg = async (nick, login, sid) => {
  const r = await fetch(B + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nick, login, password: 'secret1' }) });
  const c = r.headers.get('set-cookie').split(';')[0]; const id = (await (await fetch(PG + '/__dump')).json()).users.find(x => x.login === login).id;
  if (sid) await fetch(`${PG}/__patch?t=users&k=id&v=${id}`, { method: 'POST', body: JSON.stringify({ steam_id: sid }) });
  return { c, id, nick };
};
const S = (n) => (76561198000000000n + BigInt(n)).toString();
const ADM = await reg('DUKK', 'a@berx.mn', S(1)), BADU = await reg('BaDU', 'b@berx.mn', S(2)), TOO = await reg('Tootooroo', 't@berx.mn', S(3)), NOC = await reg('Nocturne', 'n@berx.mn', S(4));
const act = (u, type, payload = {}) => fetch(B + '/action', { method: 'POST', headers: { cookie: u.c, 'content-type': 'application/json' }, body: JSON.stringify({ type, payload }) }).then(async r => ({ s: r.status, j: await r.json() }));
const rewards = (u) => fetch(B + '/berx/rewards', { headers: { cookie: u.c } }).then(r => r.json());
let n = 0;
const ledger = (u, sid, newBrp, at, kind = 'match') => fetch(PG + '/__insert?t=berx_rating_changes', { method: 'POST', body: JSON.stringify({ id: ++n, kind, match_id: kind === 'match' ? 'm' + n : null, user_id: u.id, steam_id: sid,
  mode: 'competitive', result: kind === 'match' ? 'win' : null, delta: 200, delta_calc: 200, prev_brp: newBrp - 200, new_brp: newBrp, reason: 'test', created_by: kind === 'match' ? null : ADM.id, created_at: at }) });

console.log('== анхдагч шагнал');
ok((await fetch(B + '/berx/rewards')).status === 401, 'нэвтрээгүй → 401');
let r = await rewards(BADU);
const imm = r.items[0];
ok(r.items.length === 1 && imm.prize === 'AK-47 | Head Shot (Minimal Wear)' && imm.cond.rank === 'immortal' && imm.cond.min === 5000 && imm.status === 'open' && !imm.winner, 'анхдагч: IMMORTAL-д анх хүрсэн → AK-47 | Head Shot (MW), нээлттэй');
ok(imm.skin && imm.skin.weapon === 'AK-47' && imm.skin.name === 'Head Shot' && imm.skin.wear === 'Minimal Wear' && /^https:\/\/community\.akamai\.steamstatic\.com\/economy\/image\/.+\/360fx360f$/.test(imm.skin.image) && imm.description === '', 'бодит Steam зураг (каталогоос), урт тайлбаргүй');
const t0 = imm.createdAt; await sleep(1500);   // ledger-ийн мөрүүд шагналын дараа, ОДООГООС өмнө

console.log('\n== ялагч автоматаар (ledger)');
await ledger(NOC, S(4), 6000, t0 - 1000);                 // шагналаас ӨМНӨ — тооцохгүй
await ledger(TOO, S(3), 5400, t0 + 300, 'adjustment');   // admin засвар — тооцохгүй
await ledger(BADU, S(2), 4800, t0 + 400);                // хүрээгүй
r = await rewards(BADU);
ok(r.items[0].status === 'open' && !r.items[0].winner, 'шагналаас өмнөх BRP, admin засвар, 5000-д хүрээгүй → ялагчгүй');
await fetch(PG + '/__insert?t=berx_rating_changes', { method: 'POST', body: JSON.stringify({ id: ++n, kind: 'match', match_id: 'm' + n, user_id: NOC.id, steam_id: S(4), mode: 'competitive', result: 'loss', delta: -100, delta_calc: -100, prev_brp: 6000, new_brp: 5900, reason: 'test', created_at: t0 + 500 }) });   // аль хэдийн дээгүүр байсан (хил давсан биш)
await ledger(BADU, S(2), 5020, t0 + 900);
await ledger(TOO, S(3), 5100, t0 + 800);                 // BaDU-аас ЭРТ хүрсэн
r = await rewards(BADU);
ok(r.items[0].status === 'won' && r.items[0].winner.nick === 'Tootooroo' && r.items[0].winner.brp === 5100 && r.items[0].winner.auto, 'анх хүрсэн Tootooroo ялагч (5,100 BRP, автоматаар)');
ok((await rewards(TOO)).items[0].winner.me === true && r.items[0].winner.me === false, 'ялагчид «Та!»');
await ledger(NOC, S(4), 7000, t0 + 1000);
ok((await rewards(BADU)).items[0].winner.nick === 'Tootooroo', 'ялагч түгжигдсэн (дараа нь өөрчлөгдөхгүй)');

console.log('\n== admin');
ok((await act(BADU, 'rewards.create', { title: 'Хуурамч', prize: 'x' })).s === 403, 'энгийн гишүүн шагнал нэмж чадахгүй');
ok((await act(ADM, 'rewards.create', { title: 'x', prize: '' })).s >= 400, 'хоосон шагнал татгалзана');
const asiimov = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/data/skins-catalog.json'), 'utf8')).items.find(x => x.wn === 'AWP' && x.n === 'Asiimov');
ok((await act(ADM, 'rewards.create', { title: 'x x x', skinId: 'nope-1' })).s >= 400, 'каталогт байхгүй skin татгалзана');
ok((await act(ADM, 'rewards.create', { title: 'DOMINATOR-т анх хүрсэн', skinId: asiimov.id, wear: 'Field-Tested', cond: { type: 'first_rank', rank: 'dominator' } })).s === 200, 'admin: DOMINATOR → AWP | Asiimov (FT) (каталогоос)');
ok((await act(ADM, 'rewards.create', { title: 'Ace хийсэн хүн', prize: 'Glock-18 | Fade', description: '<script>x</script> 1 round-д 5 kill', cond: { type: 'manual' } })).s === 200, 'admin: гараар шийдэх даалгавар');
r = await rewards(ADM);
const dom = r.items.find(x => x.cond.rank === 'dominator'), man = r.items.find(x => x.cond.type === 'manual');
ok(dom.status === 'open' && !dom.winner && dom.prize === 'AWP | Asiimov (Field-Tested)' && dom.skin.image, 'DOMINATOR: нэр каталогоос, зурагтай; өмнөх BRP тооцохгүй (нээлттэй)');
ok(man && !/<script>/.test(man.description), 'тайлбараас HTML хасагдсан');
ok((await act(BADU, 'rewards.winner', { id: man.id, userId: BADU.id })).s === 403, 'гишүүн ялагч сонгож чадахгүй');
ok((await act(ADM, 'rewards.winner', { id: man.id, userId: NOC.id })).s === 200 && (await rewards(ADM)).items.find(x => x.id === man.id).winner.nick === 'Nocturne', 'admin: Nocturne-г ялагчаар сонгов');
ok((await act(ADM, 'rewards.deliver', { id: imm.id })).s === 200 && (await rewards(ADM)).items.find(x => x.id === imm.id).status === 'delivered', 'admin: AK-47-г олгосон гэж тэмдэглэв');
ok((await act(ADM, 'rewards.delete', { id: imm.id })).s >= 400, 'олгосон шагналыг устгах боломжгүй (түүх)');
ok((await act(ADM, 'rewards.close', { id: dom.id })).s === 200 && (await rewards(ADM)).items.find(x => x.id === dom.id).status === 'closed', 'admin: хаав');

/* ---------- UI ---------- */
const { chromium } = await import(pathToFileURL(path.join(process.env.PLAYWRIGHT, 'index.mjs')).href);
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const errors = [];
async function page(u, vp, tag) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
  await ctx.addCookies([{ name: u.c.split('=')[0], value: u.c.split('=').slice(1).join('='), url: ORIGIN }]);
  await ctx.route(/fonts\.(googleapis|gstatic)|steamcdn|avatars/, r => r.fulfill({ status: 200, body: '' }));
  await ctx.route(/steamstatic\.com\/economy\/image/, r => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="270"><rect width="360" height="270" fill="#8a4b2a"/></svg>' }));
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} ${e.message}`));
  p.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(`${tag} console ${m.text()}`); });
  return p;
}
console.log('\n== UI');
// чансааны жагсаалт (тэргүүлэгч) — berx_ratings
for (const [u, sid, brp] of [[TOO, S(3), 5100], [BADU, S(2), 4620], [NOC, S(4), 3900]]) await fetch(PG + '/__insert?t=berx_ratings', { method: 'POST', body: JSON.stringify({ user_id: u.id, steam_id: sid, brp, peak: brp, ranked_matches: 12, wins: 8, losses: 4, created_at: t0, updated_at: t0 }) });
await act(ADM, 'rewards.close', { id: dom.id, reopen: true });
const T = await page(TOO, { width: 1440, height: 900 }, 'winner');
await T.goto(ORIGIN + '/#rewards'); await T.waitForSelector('.rw-card', { timeout: 15000 });
ok(await T.$eval('.sidebar a[href="#rewards"]', a => /Шагнал/.test(a.textContent)), 'цэс: «Шагнал»');
ok(await T.$$eval('.rw-card', e => e.some(x => /AK-47 \| Head Shot/.test(x.textContent) && /Tootooroo/.test(x.textContent) && /Та!/.test(x.textContent) && /Олгосон/.test(x.textContent))), 'ялагчид: AK-47 Head Shot — «Та!», олгосон');
ok(!(await T.$('.rw-form')) && !(await T.$('[data-rw-winner]')), 'гишүүнд admin форм/товч алга');
ok(await T.$$eval('.rw-card', e => e.some(x => /DOMINATOR/.test(x.textContent) && /Тэргүүлэгч/.test(x.textContent))), 'нээлттэй шагнал: тэргүүлэгч + зорилгоос хэр зайтай');
if (SHOTS) await T.screenshot({ path: SHOTS + '/w1-rewards-member.png', fullPage: true });
const D = await page(ADM, { width: 1440, height: 900 }, 'admin');
await D.goto(ORIGIN + '/#rewards'); await D.waitForSelector('.rw-form');
ok(/Tootooroo, BaDU аль хэдийн REAPER|Tootooroo.*аль хэдийн REAPER/.test((await act(ADM, 'rewards.create', { title: 'REAPER-т анх', prize: 'x y', cond: { type: 'first_rank', rank: 'reaper' } })).j.error || ''), 'аль хэдийн REAPER байгаа тоглогчтой үед «анх хүрэх» шагнал нэмэхгүй (шалтгаантай)');
await D.click('.rw-form summary'); await D.waitForFunction(() => document.querySelectorAll('#rw-skins option').length > 1000, null, { timeout: 10000 });
await D.fill('#rw-title', 'Сарын MVP'); await D.fill('#rw-skin', 'USP-S | Kill Confirmed'); await D.selectOption('#rw-wear', 'Factory New'); await D.selectOption('#rw-cond', 'manual');
await D.click('[data-action="rw-create"]'); await D.waitForFunction(() => /USP-S \| Kill Confirmed/.test(document.querySelector('.page').textContent), null, { timeout: 8000 });
ok((await rewards(ADM)).items.some(x => x.prize === 'USP-S | Kill Confirmed (Factory New)' && x.skin && x.skin.image), 'admin UI: skin-ийг каталогоос нэрээр хайж нэмэв (USP-S | Kill Confirmed, FN) — зурагтай');
ok((await D.$$('.rw-img img')).length >= 3, 'карт бүр дээр skin-ий зураг');
if (SHOTS) await D.screenshot({ path: SHOTS + '/w2-rewards-admin.png', fullPage: true });
const M = await page(BADU, { width: 390, height: 844 }, 'mobile');
await M.goto(ORIGIN + '/#rewards'); await M.waitForSelector('.rw-card');
ok(await M.evaluate(() => document.documentElement.scrollWidth <= 390), 'mobile 390: хэвтээ scroll алга');
ok(errors.length === 0, 'console/page алдаа алга' + (errors.length ? ': ' + errors.slice(0, 4).join(' | ') : ''));
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); for (const p of procs) p.kill();
process.exit(fail ? 1 : 0);
