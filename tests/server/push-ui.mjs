// BERX APP (PWA) + мэдэгдлийн UI: manifest, service worker, «Апп & мэдэгдэл» таб, iPhone заавар, асаах/тохиргоо/туршилт, admin broadcast
//   PLAYWRIGHT=<module path> [CHROME_PATH=...] [SHOTS=<dir>] node tests/server/push-ui.mjs
import { spawn } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path'; import net from 'net'; import http from 'http'; import crypto from 'crypto';
import { fileURLToPath, pathToFileURL } from 'url'; import { createRequire } from 'module';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const wp = createRequire(import.meta.url)(path.join(ROOT, 'lib/webpush.js'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000, step = 100) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) { /* retry */ } await sleep(step); } return null; };
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const procs = []; const run = (args, env, logf) => { const p = spawn('node', args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); const w = fs.createWriteStream(logf); p.stdout.pipe(w); p.stderr.pipe(w); procs.push(p); return p; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'berx-pushui-'));
const SHOTS = process.env.SHOTS || null; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const V = wp.generateVapidKeys();
const [pgPort, sitePort, pushPort] = [await freePort(), await freePort(), await freePort()];
run([path.join(ROOT, 'tests/skins/fake-supabase.js'), pgPort], {}, path.join(tmp, 'pg.log'));
run([path.join(ROOT, 'server/server.js')], { PORT: sitePort, SUPABASE_URL: `http://127.0.0.1:${pgPort}`, SUPABASE_SECRET_KEY: 'sb_secret_TESTKEY123', SESSION_SECRET: 'pushui_session_secret_pushui_session',
  ADMIN_LOGINS: 'a@berx.mn', VAPID_PUBLIC_KEY: V.publicKey, VAPID_PRIVATE_KEY: V.privateKey, PUSH_ALLOW_HTTP: '1' }, path.join(tmp, 'site.log'));
const ORIGIN = `http://127.0.0.1:${sitePort}`, B = ORIGIN + '/api', PG = `http://127.0.0.1:${pgPort}`;
await until(() => fetch(B + '/health').then(r => r.ok), 10000);
// хуурамч push service (тайлж хадгална)
const inbox = {}; const keys = {};
http.createServer(async (req, res) => { const ch = []; for await (const c of req) ch.push(c); const n = req.url.split('/').pop(); const k = keys[n];
  try { (inbox[n] ||= []).push(JSON.parse(wp.decrypt(Buffer.concat(ch), k.priv, k.pub, k.auth))); } catch (e) { (inbox[n] ||= []).push({ err: e.message }); } res.writeHead(201); res.end(); }).listen(pushPort, '127.0.0.1');
function devKeys(n) { const ec = crypto.createECDH('prime256v1'); ec.generateKeys(); const auth = crypto.randomBytes(16); keys[n] = { priv: ec.getPrivateKey(), pub: ec.getPublicKey(), auth };
  return { endpoint: `http://127.0.0.1:${pushPort}/p/${n}`, keys: { p256dh: wp.b64u(ec.getPublicKey()), auth: wp.b64u(auth) } }; }
const reg = async (nick, login, sid) => {
  const r = await fetch(B + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nick, login, password: 'secret1' }) });
  const c = r.headers.get('set-cookie').split(';')[0]; const id = (await (await fetch(PG + '/__dump')).json()).users.find(x => x.login === login).id;
  if (sid) await fetch(`${PG}/__patch?t=users&k=id&v=${id}`, { method: 'POST', body: JSON.stringify({ steam_id: sid }) });
  return { c, id, nick };
};
const S = (n) => (76561198000000000n + BigInt(n)).toString();
const ADM = await reg('DUKK', 'a@berx.mn', S(1)), BADU = await reg('BaDU', 'b@berx.mn', S(2));
const dump = () => fetch(PG + '/__dump').then(r => r.json());

console.log('== PWA файлууд');
let r = await fetch(ORIGIN + '/manifest.webmanifest');
const man = await r.json();
ok(r.ok && /manifest\+json/.test(r.headers.get('content-type')), 'manifest.webmanifest (application/manifest+json)');
ok(man.display === 'standalone' && man.short_name === 'BERX' && man.start_url === './#dashboard' && man.icons.some(i => i.purpose === 'maskable'), 'manifest: standalone, BERX, maskable icon');
for (const i of man.icons) ok((await fetch(ORIGIN + '/' + i.src)).ok, 'icon ' + i.src);
r = await fetch(ORIGIN + '/sw.js'); ok(r.ok && /javascript/.test(r.headers.get('content-type')), 'sw.js');
const html = await (await fetch(ORIGIN + '/')).text();
ok(/rel="manifest"/.test(html) && /apple-mobile-web-app-capable/.test(html) && /apple-touch-icon/.test(html), 'index.html: manifest + iOS мета');

const { chromium } = await import(pathToFileURL(path.join(process.env.PLAYWRIGHT, 'index.mjs')).href);
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const errors = [];
async function open(u, { vp = { width: 1360, height: 900 }, ua = null, stub = null } = {}) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, ...(ua ? { userAgent: ua, isMobile: true, hasTouch: true } : {}) });
  await ctx.addCookies([{ name: u.c.split('=')[0], value: u.c.split('=').slice(1).join('='), url: ORIGIN }]);
  if (stub) {
    await ctx.grantPermissions(['notifications'], { origin: ORIGIN });
    // Headless Chrome push service (FCM) руу хүрэхгүй → PushManager-ийг тестийн push service руу чиглүүлнэ
    await ctx.addInitScript(`(() => { const SUB = ${JSON.stringify(stub)}; let cur = null;
      const mk = (o) => ({ endpoint: SUB.endpoint, options: { applicationServerKey: o.applicationServerKey }, toJSON: () => ({ endpoint: SUB.endpoint, keys: SUB.keys }), unsubscribe: async () => { cur = null; return true; } });
      if (window.PushManager) { PushManager.prototype.subscribe = async function (o) { cur = mk(o); return cur; }; PushManager.prototype.getSubscription = async function () { return cur; }; } })();`);
  }
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|fonts\.g|ERR_INTERNET|net::ERR/.test(m.text())) errors.push(m.text()); });
  return { ctx, page };
}

console.log('\n== Desktop: service worker, banner, асаах');
const dev = devKeys('adm');
let { ctx, page } = await open(ADM, { stub: dev });
await page.goto(ORIGIN + '/#dashboard'); await page.waitForSelector('.brp-card, .card', { timeout: 15000 });
const swScope = await page.evaluate(() => navigator.serviceWorker.ready.then(r => r.scope));
ok(swScope === ORIGIN + '/', 'service worker бүртгэгдсэн (scope /) ' + swScope);
const banner = await page.waitForSelector('.pn-banner', { timeout: 8000 }).catch(() => null);
ok(!!banner && /Утсан дээрээ BERX/.test(await banner.textContent()), 'нүүр хуудас: «Утсан дээрээ BERX» санал');
if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'push-banner.png') });
await page.click('.pn-banner [data-tab="push"]');
await page.waitForSelector('[data-action="pn-enable"]', { timeout: 8000 });
ok(/Апп & мэдэгдэл/.test(await page.textContent('.tabs')), 'Тохиргоо → «Апп & мэдэгдэл» таб');
ok(!!await page.$('#pn-title') && !!await page.$('[data-action="pn-broadcast"]'), 'admin: «Бүх гишүүнд мэдэгдэл илгээх» карт');
await page.click('[data-action="pn-enable"]');
await page.waitForSelector('.pn-on', { timeout: 8000 });
let d = await dump();
ok(d.berx_push_subs && d.berx_push_subs.length === 1 && d.berx_push_subs[0].user_id === ADM.id && d.berx_push_subs[0].endpoint === dev.endpoint, 'асаахад захиалга сайтад хадгалагдлаа');
ok(!!await until(() => (inbox.adm || []).find(x => x.title === '🔔 BERX туршилт')), 'асаасан даруйд туршилтын мэдэгдэл утсанд ирэв (тайлж шалгав)');
ok((await page.$$('[data-pn-cat]')).length === 3, '3 ангилал (сервер / тэмцээн / rank)');
if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'push-on-desktop.png'), fullPage: true });
await page.uncheck('[data-pn-cat="rank"]');
ok(!!await until(async () => (await dump()).berx_push_subs[0].prefs.rank === false), 'rank ангилал унтраахад DB-д хадгалагдав');
inbox.adm = [];
await page.click('[data-action="pn-test"]');
ok(!!await until(() => (inbox.adm || []).length), '«Туршилтын мэдэгдэл» товч');
// admin broadcast (UI → confirm)
await page.fill('#pn-title', 'Өнөө орой тэмцээн'); await page.fill('#pn-body', '21:00-д BO3 🔥'); await page.selectOption('#pn-url', '#server');
inbox.adm = [];
await page.click('[data-action="pn-broadcast"]'); await page.click('[data-action="confirm-yes"]');
const bc = await until(() => (inbox.adm || []).find(x => x.title === '📣 Өнөө орой тэмцээн'));
ok(bc && bc.body === '21:00-д BO3 🔥' && bc.url === '#server', 'admin broadcast UI → утсанд ирэв');
ok(await page.inputValue('#pn-title') === '', 'илгээсний дараа форм цэвэрлэгдэв');
await page.click('[data-action="pn-disable"]');
await page.waitForSelector('[data-action="pn-enable"]', { timeout: 8000 });
ok(!((await dump()).berx_push_subs || []).length, 'унтраахад захиалга устав');
await page.goto(ORIGIN + '/#dashboard'); await page.waitForSelector('.pn-banner', { timeout: 8000 });
await page.click('[data-action="pn-hide"]'); await sleep(200);
ok(!await page.$('.pn-banner'), 'banner хаагдав');
await page.reload(); await page.waitForSelector('.brp-card, .card', { timeout: 15000 }); await sleep(800);
ok(!await page.$('.pn-banner'), 'хаасан banner дахин гарахгүй (14 хоног)');
await ctx.close();

console.log('\n== iPhone (Safari, апп болгоогүй)');
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
({ ctx, page } = await open(BADU, { vp: { width: 390, height: 844 }, ua: IOS_UA }));
await page.goto(ORIGIN + '/#dashboard'); await page.waitForSelector('.pn-banner', { timeout: 15000 });
ok(/iPhone-доо апп болгож/.test(await page.textContent('.pn-banner')), 'iPhone banner: «iPhone-доо апп болгож…»');
await page.click('.pn-banner [data-tab="push"]'); await page.waitForSelector('.pn-steps', { timeout: 8000 });
const steps = await page.textContent('.pn-steps');
ok(/Safari/.test(steps) && /Add to Home Screen/.test(steps) && /Share/.test(steps), 'iPhone заавар: Safari → Share → Add to Home Screen');
ok(!await page.$('[data-action="pn-enable"]') && /нүүр дэлгэцний BERX аппаас/.test(await page.textContent('.pn-card')), 'апп болгоогүй үед «асаах» товчгүй, тайлбартай');
ok(!await page.$('#pn-title'), 'энгийн гишүүнд broadcast карт алга');
const wide = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
ok(wide, 'утсан дээр хэвтээ гүйлгээгүй');
if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'push-iphone-safari.png'), fullPage: true });
await ctx.close();

console.log('\n== iPhone (нүүр дэлгэцний апп)');
const dev2 = devKeys('badu');
({ ctx, page } = await open(BADU, { vp: { width: 390, height: 844 }, ua: IOS_UA, stub: dev2 }));
await ctx.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { get: () => true }); });
await page.goto(ORIGIN + '/#admin'); await page.waitForSelector('.tabs', { timeout: 15000 });
await page.click('[data-v="push"]'); await page.waitForSelector('[data-action="pn-enable"]', { timeout: 8000 });
ok(/апп хэлбэрээр нээгдсэн/.test(await page.textContent('.pn-card')), 'standalone: «апп хэлбэрээр нээгдсэн»');
await page.click('[data-action="pn-enable"]'); await page.waitForSelector('.pn-on', { timeout: 8000 });
ok(!!await until(() => (inbox.badu || []).length), 'iPhone апп: асаагаад туршилт ирэв');
if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'push-iphone-app.png'), fullPage: true });
// хэрэглэгчийн цэснээс
await page.goto(ORIGIN + '/#dashboard'); await page.waitForSelector('.user-btn', { timeout: 8000 });
ok(!await page.$('.pn-banner'), 'асаасан хүнд banner гарахгүй');
await page.click('.user-btn');
ok(!!await page.$('.dropdown [data-tab="push"]'), 'хэрэглэгчийн цэс: «Апп & мэдэгдэл»');
await ctx.close();

ok(!errors.length, 'JS алдаагүй ' + errors.slice(0, 3).join(' | '));
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
for (const p of procs) p.kill('SIGKILL');
process.exit(fail ? 1 : 0);
