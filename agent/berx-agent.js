#!/usr/bin/env node
/* =========================================================
 * BERX Agent — таны компьютер дээр CS2 сервертэй хамт ажиллана
 * ---------------------------------------------------------
 *   CS2 Dedicated Server  ⇄ (RCON, localhost) ⇄  BERX Agent  ⇄ (HTTPS) ⇄  berx-cs2-crew.vercel.app
 *
 *  • Зөвхөн ГАДАГШ HTTPS хүсэлт: сайт руу порт нээх хэрэггүй.
 *  • RCON нууц үг энэ компьютерээс гарахгүй (сайт, GitHub, Supabase-д байхгүй).
 *  • Сайтаас ирсэн командыг allowlist-ээр дахин шалгаж, зөвхөн тодорхой RCON
 *    командууд руу хөрвүүлнэ. Дурын RCON текст хэзээ ч гүйцэтгэхгүй.
 *  • Node.js 18+ хэрэгтэй, npm install хэрэггүй.
 *
 *  Ажиллуулах:  node agent/berx-agent.js        (тохиргоо: agent/.env)
 * ========================================================= */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const VERSION = '1.7.0';

/* ---------- тохиргоо ---------- */
(function loadEnv() {
  // .env (үндсэн, хөндөхгүй) + .env.skins (SKIN INVENTORY синкийн тусдаа тохиргоо, заавал биш)
  const main = process.env.BERX_AGENT_ENV || path.join(__dirname, '.env');
  for (const f of [main, path.join(path.dirname(main), '.env.skins')]) {
  if (!fs.existsSync(f)) continue;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  }
})();
const CFG = {
  site: (process.env.BERX_URL || 'https://berx-cs2-crew.vercel.app').replace(/\/$/, ''),
  secret: process.env.SERVER_AGENT_SECRET || '',
  rconHost: process.env.RCON_HOST || '127.0.0.1',
  rconPort: +process.env.RCON_PORT || 27015,
  rconPassword: process.env.RCON_PASSWORD || '',
  publicAddress: process.env.PUBLIC_ADDRESS || '',
  cs2Dir: process.env.CS2_DIR || '',
  eventsPort: +process.env.EVENTS_PORT || 27050,
  pollMs: Math.max(2000, +process.env.POLL_MS || 5000),
  maxPlayers: +process.env.MAX_PLAYERS || 12,
  debug: process.env.DEBUG === '1'
};
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const dbg = (...a) => CFG.debug && log('[debug]', ...a);
function fatal(msg) { console.error('✖ ' + msg); process.exit(1); }
if (CFG.secret.length < 24) fatal('SERVER_AGENT_SECRET (24+ тэмдэгт) agent/.env-д тохируулна уу — Vercel дээрхтэй ИЖИЛ байх ёстой.');
if (!CFG.rconPassword) fatal('RCON_PASSWORD agent/.env-д тохируулна уу (server.cfg-ийн rcon_password-тэй ижил).');

/* Source RCON client → agent/rcon.js (1.5.1: дараалал, echo маркер, timeout/хоосон хариу ялгах, дахин холболт) */
const { Rcon } = require('./rcon');
const { parseStatusRows, findUserid } = require('./status');
const { createAccess } = require('./access');
const { createGuard } = require('./guard');

/* ---------- state ---------- */
const rcon = new Rcon(CFG.rconHost, CFG.rconPort, CFG.rconPassword, { log });
const state = { online: false, map: null, mode: 'competitive', phase: 'unknown', score: null, players: [], hostname: null, matchzy: false,
  settings: {}, appliedTeamsVersion: null, lastSettingsAt: 0, lastPluginCheck: 0,
  // Phase 3: BERX Guard (CounterStrikeSharp плагин) — Ranked AIM-ийн sv_cheats/point_servercommand хамгаалалт. null = шалгаагүй
  guard: null };
const eventSecret = crypto.randomBytes(16).toString('hex');
// GOTV demo: MatchZy map дуусахад zip-ийг энэ agent руу (зөвхөн 127.0.0.1, token-той URL) илгээнэ → Supabase Storage (agent/demo-uploader.js)
const demoToken = crypto.randomBytes(16).toString('hex');
let demoUploader = null;
try {
  const { createDemoUploader } = require('./demo-uploader');
  demoUploader = createDemoUploader({ dir: process.env.BERX_DEMO_QUEUE || path.join(__dirname, 'demos-queue'), api: (p, b) => api(p, b), log });
  setTimeout(() => { try { demoUploader.resume(); } catch (e) { log('⚠ Demo дараалал:', e.message); } }, 15000).unref();
} catch (e) { log('⚠ Demo хуулах идэвхгүй: agent хавтсанд demo-uploader.js байгаа эсэхийг шалгана уу —', e.message); }
const demoUrlCmd = () => `matchzy_demo_upload_url "http://127.0.0.1:${CFG.eventsPort}/demo/${demoToken}"`;

async function ensureRcon() {
  if (rcon.ready) return true;
  try {
    await rcon.connect(); log('✓ RCON холбогдлоо', `${CFG.rconHost}:${CFG.rconPort}`);
    // MatchZy event-үүдийг энэ agent руу (зөвхөн localhost) илгээлгэнэ
    await rcon.exec(`matchzy_remote_log_url "http://127.0.0.1:${CFG.eventsPort}/matchzy"`).catch(() => {});
    await rcon.exec('matchzy_remote_log_header_key "X-Berx-Agent"').catch(() => {});
    await rcon.exec(`matchzy_remote_log_header_value "${eventSecret}"`).catch(() => {});
    if (demoUploader) await rcon.exec(demoUrlCmd()).catch(() => {});
    state.lastPluginCheck = 0; state.lastMapCheck = 0;
    return true;
  } catch (e) { if (state.online !== false) log('✖ RCON холбогдсонгүй:', e.message); rcon.close(); return false; }
}

/* ---------- серверийн мэдээлэл унших ---------- */
const TEAMNUM = { 1: 'SPEC', 2: 'T', 3: 'CT' };
function normTeam(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return TEAMNUM[v] || null;
  const s = String(v).toLowerCase();
  if (s.includes('counter') || s === 'ct' || s === '3') return 'CT';
  if (s.includes('terror') || s === 't' || s === '2') return 'T';
  if (s.includes('spec') || s === '1') return 'SPEC';
  return null;
}
function steam64(v) {
  if (!v) return null; const s = String(v);
  if (/^7656119\d{10}$/.test(s)) return s;
  const m = s.match(/\[U:1:(\d+)\]/); if (m) return (BigInt(m[1]) + 76561197960265728n).toString();
  const m2 = s.match(/STEAM_\d:(\d):(\d+)/); if (m2) return (BigInt(m2[2]) * 2n + BigInt(m2[1]) + 76561197960265728n).toString();
  return null;
}
let statusKeysLogged = false;
async function readStatus() {
  // 1) status_json (CS2) — бүтэц нь шинэчлэлээр өөрчлөгдөж болох тул уян хатан уншина
  const raw = await rcon.exec('status_json').catch(() => '');
  const i = raw.indexOf('{');
  if (i >= 0) {
    try {
      const j = JSON.parse(raw.slice(i, raw.lastIndexOf('}') + 1));
      dbg('status_json keys:', Object.keys(j), j.server ? Object.keys(j.server) : '');
      const srv = j.server || j;
      const list = srv.clients || j.clients || srv.players || j.players || [];
      if (!statusKeysLogged && Array.isArray(list) && list[0] && typeof list[0] === 'object') { statusKeysLogged = true; log('ℹ status_json тоглогчийн талбарууд: ' + Object.keys(list[0]).slice(0, 30).join(',')); }   // зөвхөн нэр (утга биш)
      state.map = srv.map || srv.map_name || j.map || state.map;
      state.hostname = srv.hostname || srv.name || state.hostname;
      state.players = (Array.isArray(list) ? list : []).map(p => ({
        name: p.name || p.player_name || '?', steamId: steam64(p.steamid64 || p.steamid || p.xuid || p.steam_id || p.accountid && `[U:1:${p.accountid}]`),
        bot: !!(p.bot || p.is_bot || p.fakeplayer || p.isbot), ping: p.ping ?? p.latency ?? null,
        team: normTeam(p.team ?? p.teamnum ?? p.team_num ?? p.team_name), userid: p.userid ?? p.user_id ?? p.slot ?? p.id ?? null
      })).filter(p => p.name !== 'SourceTV');
      return true;
    } catch (e) { dbg('status_json parse алдаа', e.message); }
  }
  // 2) энгийн status (SteamID байхгүй байж болно)
  const s = await rcon.exec('status');
  if (!s || !s.trim()) return false;   // сервер завгүй (жишээ нь Workshop map татаж/ачаалж байна)
  const mm = s.match(/\[1:\s*([\w]+)\s*\|/) || s.match(/map\s*:\s*([\w]+)/i); if (mm) state.map = mm[1];
  const hm = s.match(/hostname\s*:\s*(.+)/i); if (hm) state.hostname = hm[1].trim();
  state.players = parseStatusRows(s);
  return true;
}
const SETTINGS = ['sv_cheats', 'mp_roundtime', 'mp_maxrounds', 'mp_startmoney', 'mp_freezetime', 'mp_friendlyfire', 'mp_overtime_enable', 'sv_infinite_ammo', 'game_mode', 'game_type', 'tv_enable'];
async function readSettings() {
  const out = {};
  for (const c of SETTINGS) { const r = await rcon.exec(c).catch(() => ''); const m = r.match(new RegExp(c + '\\s*=\\s*([\\-\\d.]+|true|false)', 'i')); if (m) out[c] = m[1]; }
  state.settings = out;
  enforceFF(out.mp_friendlyfire);
  const gm = +out.game_mode, gt = +out.game_type;
  if (gt === 0 && gm === 2) state.mode = 'wingman'; else if (state.mode === 'wingman') state.mode = 'competitive';
}
// Friendly fire: админы сонголтыг санана (arena.ff). MatchZy live.cfg / gamemode cfg / map солих үед mp_friendlyfire-ийг
// дахин 1 болгодог тул (өмнө нь «унтраасан ч унтрахгүй» байсан) going_live, round_start, тохиргоо уншилт бүрт дахин тавина.
function enforceFF(current) {
  if (arena.ff !== 0 && arena.ff !== 1) return;
  if (current !== undefined && current !== null && Number(/^true$/i.test(current) ? 1 : /^false$/i.test(current) ? 0 : current) === arena.ff) return;
  if (current !== undefined) log(`↺ Friendly fire ${arena.ff ? 'ON' : 'OFF'} дахин тавив (сервер ${current} болгосон байсан)`);
  rcon.send(`mp_friendlyfire ${arena.ff}`);
  if (state.settings) state.settings.mp_friendlyfire = String(arena.ff);
}
async function checkPlugins() {
  const r = await rcon.exec('css_plugins list').catch(() => '');
  state.matchzy = /matchzy/i.test(r);
  if (state.matchzy && demoUploader) await rcon.exec(demoUrlCmd()).catch(() => {});   // plugin/config дахин ачаалагдсан ч demo хаяг хэвээр
  await checkBerxGuard();
  // Ranked AIM явагдаагүй үед хамгаалалт асаалттай үлдсэн бол (гар аргаар асаасан, agent гэнэт зогссон г.м.) унтраана
  if (state.guard && state.guard.ok && state.guard.enforcing && !(arena.aim && arena.aim.ranked)) {
    log('⚠ BERX Guard Ranked AIM-аас гадуур асаалттай байна — унтраана (Competitive/Practice-д sv_cheats шаардлагатай)');
    await checkBerxGuard('css_berx_guard_off');
  }
}
// BERX Guard (agent/guard.js): echo маркертай найдвартай уншилт, хязгаарлагдмал дахин оролдлого (timeout → RCON дахин холбох).
// Ангилал: ok | degraded | not_installed | empty | timeout | rcon_down | invalid
const workshopBusy = () => !!(arena && arena.workshop && ['requested', 'downloading', 'loading'].includes(arena.workshop.phase));
const guardClient = createGuard({
  query: (cmd) => rcon.query(cmd, { timeout: 4000 }),
  reconnect: async () => { await rcon.reconnect(); log('✓ RCON дахин холбогдлоо (BERX Guard шалгалт)'); },
  canReconnect: () => !workshopBusy(),
  log
});
async function checkBerxGuard(cmd = 'css_berx_guard_status') {
  const prev = state.guard;
  const g = await guardClient.run(cmd);
  // Плагин баталгаатай байсан бөгөөд одоо түр хариугүй (timeout/хоосон) бол хувилбарыг санана — гэхдээ ok=false (хамгаалалт тойрохгүй)
  state.guard = { ...g, version: g.version || (prev && prev.version) || null };
  if (!prev || prev.state !== g.state) {
    if (g.ok) log(`✓ BERX Guard v${g.version}: enforcing=${g.enforcing ? 1 : 0} cheats=${g.cheats ? 1 : 0}`);
    else if (g.state !== 'not_installed' || (prev && prev.state !== 'not_installed')) log(`⚠ BERX Guard: ${guardClient.MESSAGES[g.state] || g.state}${g.error ? ' (' + g.error + ')' : ''}`);
  }
  return state.guard;
}

/* ---------- MatchZy event-үүд (localhost HTTP) ---------- */
http.createServer((req, res) => {
  // CS2 server log (AIM горимын оноо): logaddress_add_http "http://127.0.0.1:<EVENTS_PORT>/cs2log/<token>" — token нь зөвхөн энэ agent-д
  if (req.method === 'POST' && typeof onCs2Log === 'function' && arenaLogToken() && req.url === '/cs2log/' + arenaLogToken()) {
    let body = ''; req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => { res.writeHead(200); res.end('ok'); try { onCs2Log(body); } catch (e) { dbg('cs2log', e.message); } });
    return;
  }
  if (req.method === 'POST' && demoUploader && req.url === '/demo/' + demoToken) {
    demoUploader.receive(req).then(({ file, meta }) => {
      res.writeHead(200); res.end('ok');
      log(`🎬 Demo ирлээ: ${meta.fileName} (${(meta.size / 1048576).toFixed(1)}MB) — сайт руу хуулж байна`);
      demoUploader.upload(file);
    }).catch(e => { log('⚠ Demo:', e.message); if (!res.headersSent) { res.writeHead(400); res.end(); } });
    return;
  }
  if (req.method !== 'POST' || req.url !== '/matchzy' || req.headers['x-berx-agent'] !== eventSecret) { res.writeHead(404); return res.end(); }
  let body = ''; req.on('data', c => { body += c; if (body.length > 2e5) req.destroy(); });
  req.on('end', () => {
    res.writeHead(200); res.end('ok');
    let e; try { e = JSON.parse(body); } catch { return; }
    const ev = String(e.event || '').toLowerCase(); dbg('MatchZy event', ev);
    const sideOf = (t, def) => normTeam(t && t.side) || def;
    const scoreFrom = () => {
      const t1 = e.team1 || {}, t2 = e.team2 || {};
      if (t1.score === undefined && t2.score === undefined) return;
      const s1 = sideOf(t1, 'CT'), sc = { ct: 0, t: 0 };
      sc[s1 === 'CT' ? 'ct' : 't'] = +t1.score || 0; sc[s1 === 'CT' ? 't' : 'ct'] = +t2.score || 0; state.score = sc;
    };
    if (ev === 'going_live' || ev === 'round_end' || ev === 'round_start') { state.phase = 'live'; scoreFrom(); if (ev === 'going_live') state.paused = false; if (ev !== 'round_end') enforceFF(); }
    else if (ev === 'map_result' || ev === 'series_end') { state.phase = 'finished'; state.paused = false; scoreFrom(); }
    else if (ev === 'match_paused' || ev === 'pause_began') state.paused = true;
    else if (ev === 'match_unpaused' || ev === 'unpause') state.paused = false;
    else if (ev === 'series_start' || ev === 'match_config_load' || ev === 'knife_round_start') { state.phase = ev === 'knife_round_start' ? 'live' : 'warmup'; state.score = { ct: 0, t: 0 }; }
    else if (ev === 'map_picked' || ev === 'side_picked') { /* ignore */ }
    // BERX TOURNAMENT цуврал (map-ын дүн, дараагийн map, voice)
    if (!arena.aim && seriesRunner) { try { seriesRunner.onEvent(e); } catch (err) { log('⚠ Цуврал:', err.message); } }
    // Тоглолтын түүх: Competitive-ийн дүн, хил нь MatchZy-ийн өөрийнх (AIM-д MatchZy унтраалттай)
    if (!arena.aim && matchHistory) matchHistory.onMatchZy(e, { map: (seriesRunner && seriesRunner.mapFor(e.matchid)) || state.map, type: arena.matchType === 'ranked' ? 'ranked' : 'casual', serverMode: state.mode,
      cheats: state.settings && state.settings.sv_cheats !== undefined ? /^(1|true)$/i.test(String(state.settings.sv_cheats)) : null, guard: state.guard });
    heartbeat().catch(() => {});
  });
}).listen(CFG.eventsPort, '127.0.0.1', () => log(`✓ MatchZy event сонсож байна: 127.0.0.1:${CFG.eventsPort}`))
  .on('error', (e) => log('⚠ Event port нээгдсэнгүй:', e.message));

/* ---------- Allowlist: сайтын команд → RCON ---------- */
const MAPS = { mirage: 'de_mirage', dust2: 'de_dust2', inferno: 'de_inferno', nuke: 'de_nuke', ancient: 'de_ancient', anubis: 'de_anubis', cache: 'de_cache' };
// Серверт суугаагүй map-ыг Workshop-оос ачаалах (заавал биш): agent/.env-д WORKSHOP_CACHE=<workshop id> гэх мэт
const WORKSHOP = Object.fromEntries(Object.keys(MAPS).map(id => [id, process.env['WORKSHOP_' + id.toUpperCase()]]).filter(([, v]) => /^\d{6,12}$/.test(v || '')));

/* ---------- Map серверт суусан эсэхийг шалгах (таамаглахгүй) ----------
 *  1) CS2_DIR тохируулсан бол: game/csgo/maps/<map>.vpk файл байгаа эсэх
 *  2) үгүй бол RCON "maps *" жагсаалт
 *  3) аль нь ч болохгүй бол тодорхойгүй (null) — сайт анхааруулга харуулахгүй, changelevel-ийн хариугаар шалгана */
let installed = null;
async function checkMaps() {
  const dir = CFG.cs2Dir && path.join(CFG.cs2Dir, 'game', 'csgo', 'maps');
  if (dir && fs.existsSync(dir)) {
    installed = Object.fromEntries(Object.entries(MAPS).map(([id, m]) => [id, fs.existsSync(path.join(dir, m + '.vpk')) || fs.existsSync(path.join(dir, m + '.bsp'))]));
  } else {
    const r = await rcon.exec('maps *').catch(() => '');
    installed = /\bde_\w+/.test(r) ? Object.fromEntries(Object.entries(MAPS).map(([id, m]) => [id, new RegExp('\\b' + m + '\\b').test(r)])) : null;
  }
  const missing = installed ? Object.keys(installed).filter(id => !installed[id]) : [];
  if (missing.length) log('⚠ Серверт суугаагүй map:', missing.map(id => MAPS[id] + (WORKSHOP[id] ? ` (Workshop ${WORKSHOP[id]} ашиглана)` : '')).join(', '));
  dbg('maps installed:', installed);
}
const mapsAvailable = () => installed ? Object.fromEntries(Object.keys(MAPS).map(id => [id, !!(installed[id] || WORKSHOP[id])])) : null;
const n = (v, min, max) => { const x = Math.round(Number(v)); if (!Number.isFinite(x) || x < min || x > max) throw new Error(`утга ${min}-${max}`); return x; };
const b = (v) => (v === true || v === 1 || v === '1' || v === 'true');
const curMap = () => (state.map && /^[\w]+$/.test(state.map) ? state.map : 'de_mirage');
const PRACTICE = ['sv_cheats 1', 'mp_limitteams 0', 'mp_autoteambalance 0', 'mp_freezetime 0', 'mp_roundtime 60', 'mp_roundtime_defuse 60', 'mp_buy_anywhere 1',
  'mp_buytime 9999', 'mp_maxmoney 60000', 'mp_startmoney 60000', 'sv_infinite_ammo 1', 'ammo_grenade_limit_total 5', 'sv_grenade_trajectory_prac_pipreview 1', 'mp_warmup_end', 'mp_restartgame 1'];
const HANDLERS = {
  changemap: (a) => {
    const m = MAPS[a.map]; if (!m) throw new Error('map зөвшөөрөгдөөгүй');
    const cmd = installed && installed[a.map] === false
      ? (WORKSHOP[a.map] ? `host_workshop_map ${WORKSHOP[a.map]}` : null)
      : `changelevel ${m}`;
    if (!cmd) throw new Error(`${m} серверт суугаагүй байна. SteamCMD-ээр CS2-оо шинэчилнэ үү (app_update 730 validate).`);
    state.score = null; state.phase = 'warmup'; state.paused = false; return [cmd];
  },
  mode: (a) => {
    if (a.value === 'competitive') { state.mode = 'competitive'; return ['game_type 0', 'game_mode 1', 'sv_cheats 0', `changelevel ${curMap()}`]; }
    if (a.value === 'wingman') { state.mode = 'wingman'; return ['game_type 0', 'game_mode 2', 'sv_cheats 0', `changelevel ${curMap()}`]; }
    if (a.value === '1v1') { state.mode = '1v1'; return ['game_type 0', 'game_mode 1', 'sv_cheats 0', 'mp_maxrounds 16', 'mp_overtime_enable 1', `changelevel ${curMap()}`]; }
    if (a.value === 'practice') { state.mode = 'practice'; state.phase = 'practice'; return PRACTICE; }
    throw new Error('горим зөвшөөрөгдөөгүй');
  },
  roundtime: (a) => { const v = n(a.value, 1, 60); return [`mp_roundtime ${v}`, `mp_roundtime_defuse ${v}`, `mp_roundtime_hostage ${v}`]; },
  maxrounds: (a) => [`mp_maxrounds ${n(a.value, 1, 60)}`],
  startmoney: (a) => [`mp_startmoney ${n(a.value, 0, 60000)}`],
  freezetime: (a) => [`mp_freezetime ${n(a.value, 0, 60)}`],
  friendlyfire: (a) => { arena.ff = b(a.value) ? 1 : 0; saveArena(); return [`mp_friendlyfire ${arena.ff}`]; },
  overtime: (a) => [`mp_overtime_enable ${b(a.value) ? 1 : 0}`],
  knife: (a) => { if (!state.matchzy) throw new Error('Knife round-д MatchZy plugin хэрэгтэй'); return [`matchzy_knife_enabled_default ${b(a.value) ? 'true' : 'false'}`]; },
  infinite_ammo: (a) => b(a.value) ? ['sv_cheats 1', 'sv_infinite_ammo 1'] : ['sv_infinite_ammo 0'],
  bot_add: (a) => [a.team === 'T' ? 'bot_add_t' : 'bot_add_ct'],
  bot_kick: () => ['bot_kick'],
  warmup_start: () => { state.phase = 'warmup'; return ['mp_warmup_start']; },
  warmup_end: () => ['mp_warmup_end'],
  // Түр зогсоосон (pause) үед «Эхлүүлэх» = үргэлжлүүлэх: оноо, round хэвээр (restart ХИЙХГҮЙ)
  match_start: () => {
    if (state.paused) { state.paused = false; return state.matchzy ? ['css_forceunpause'] : ['mp_unpause_match']; }
    state.score = { ct: 0, t: 0 }; return state.matchzy ? ['css_start'] : ['mp_warmup_end', 'mp_restartgame 1'];
  },
  match_restart: () => { state.score = { ct: 0, t: 0 }; state.paused = false; return ['mp_restartgame 1']; },
  // «Зогсоох» = PAUSE (дараагийн freezetime-д тоглолт түр зогсоно). Өмнө нь css_restart илгээж тоглолтыг дахин эхлүүлдэг байсан — засав.
  match_stop: () => { state.paused = true; return state.matchzy ? ['css_forcepause'] : ['mp_pause_match']; },
  kick: async (a) => {
    let p = state.players.find(x => x.steamId === a.steamId);
    if (!p) { await readStatus().catch(() => false); p = state.players.find(x => x.steamId === a.steamId); }    // 5с-ийн кэш хуучирсан байж болно
    if (!p) throw new Error('Тоглогч серверт олдсонгүй');
    if (p.userid !== null && p.userid !== undefined && /^\d+$/.test(String(p.userid))) return [`kickid ${p.userid}`];
    // CS2 status_json userid өгөхгүй → энгийн status-ийн мөрөөс нэрээр (яг ганц таарвал) олно
    const r = findUserid(p.name, parseStatusRows(await rcon.exec('status')));
    if (r.error) throw new Error(r.error);
    return [`kickid ${r.userid}`];
  }
};

let lastTeams = { teams: { CT: [], T: [], SPEC: [] }, version: null };
function writeMatchConfig() {
  if (!state.matchzy) throw new Error('Багийг SteamID64-ээр түгжихэд MatchZy plugin хэрэгтэй');
  if (!CFG.cs2Dir) throw new Error('CS2_DIR тохируулаагүй (agent/.env)');
  const dir = path.join(CFG.cs2Dir, 'game', 'csgo');
  if (!fs.existsSync(dir)) throw new Error('CS2_DIR буруу: ' + dir + ' олдсонгүй');
  const t = lastTeams.teams;
  const pl = (arr) => Object.fromEntries(arr.filter(p => /^7656119\d{10}$/.test(p.steamId || '')).map(p => [p.steamId, String(p.nick).replace(/["\\]/g, '').slice(0, 24)]));
  const per = Math.max(1, t.CT.length, t.T.length);
  const cfg = {
    matchid: 'berx-' + Date.now(), num_maps: 1, maplist: [curMap()], map_sides: ['team1_ct'], skip_veto: true, clinch_series: true,
    players_per_team: state.mode === 'wingman' ? Math.min(2, per) : state.mode === '1v1' ? 1 : Math.min(5, per),
    team1: { name: 'BERX CT', players: pl(t.CT) }, team2: { name: 'BERX T', players: pl(t.T) },
    spectators: { players: pl(t.SPEC) }
  };
  fs.writeFileSync(path.join(dir, 'berx_match.json'), JSON.stringify(cfg, null, 2));
  return ['matchzy_loadmatch berx_match.json'];
}

/* ---------- BERX TOURNAMENT: цуврал (agent/series-runner.js) ---------- */
let seriesRunner = null, latestSeries = null;
try {
  const { createSeriesRunner } = require('./series-runner');
  seriesRunner = createSeriesRunner({
    cs2Dir: CFG.cs2Dir, log, stateFile: process.env.BERX_SERIES_STATE || undefined,
    nextMapMs: +process.env.SERIES_NEXT_MAP_MS || undefined, endKickMs: +process.env.SERIES_END_KICK_MS || undefined,
    send: (c) => rcon.send(c), exec: (c) => rcon.exec(c),
    mapName: (id) => (installed && installed[id] === false && WORKSHOP[id] ? WORKSHOP[id] : MAPS[id]),
    spectators: () => (lastTeams.teams.SPEC || []).filter(p => p.steamId).map(p => ({ steamId: p.steamId, nick: p.nick })),
    kickAll: async (why) => {
      const rows = parseStatusRows(await rcon.exec('status')).filter(r => !r.bot);
      for (const r of rows) await rcon.exec(`kickid ${r.userid}`);
      if (rows.length) log(`⏏ ${rows.length} тоглогчийг серверээс гаргалаа (${why})`);
    }
  });
  if (seriesRunner.state) log(`Цуврал үргэлжилж байна: ${seriesRunner.state.names.team1} vs ${seriesRunner.state.names.team2} (Map ${seriesRunner.state.idx + 1})`);
} catch (e) { log('⚠ Цуврал (BERX TOURNAMENT) идэвхгүй: agent хавтсанд series-runner.js байгаа эсэхийг шалгана уу —', e.message); }
const SERIES_HANDLERS = {
  async series_load(a) {
    if (!seriesRunner) throw new Error('Agent дээр series-runner.js алга — agent-аа шинэчилнэ үү');
    if (!state.matchzy) throw new Error('Цувралд MatchZy plugin хэрэгтэй');
    if (!latestSeries || latestSeries.id !== a.id || latestSeries.status !== 'ready') throw new Error('Цуврал бэлэн биш (veto дуусаагүй эсвэл цуцлагдсан)');
    return seriesRunner.load(latestSeries, MAPS);
  },
  async series_cancel() { if (seriesRunner && seriesRunner.cancel()) log('■ Цуврал цуцлагдлаа'); return []; }
};

/* =========================================================
 * Workshop map + AIM 1V1 горим (agent/arena-modes.js, agent/workshop-maps.json)
 *  • Workshop ID-г зөвхөн workshop-maps.json-ийн allowlist-ээс авна.
 *  • AIM-д орохдоо одоогийн convar-уудыг .berx-arena-state.json-д хадгалж (нууц мэдээлэлгүй),
 *    Competitive руу буцахад сэргээнэ. MatchZy-г matchzy_autostart_mode 0-ээр унтуулна.
 *  • "Бэлэн" = сервер status-аар тэр map-ыг мэдээлж, AIM тохиргоог буцааж уншиж баталсан.
 * ========================================================= */
let arenaLib = null, CATALOG = [];
try { arenaLib = require('./arena-modes'); CATALOG = arenaLib.loadCatalog(); }
catch (e) { log('⚠ Workshop/AIM идэвхгүй: agent хавтсанд arena-modes.js, workshop-maps.json байгаа эсэхийг шалгана уу —', e.message); }
const wsEntry = (id) => CATALOG.find(m => m.id === id) || null;
const ARENA_CONFIG_TIMEOUT_MS = Math.max(10000, +process.env.ARENA_CONFIG_TIMEOUT_MS || 60000);  // map дээр гарснаас хойш тохиргоо батлах хугацаа
const ARENA_VERIFY_MS = Math.max(5000, +process.env.ARENA_VERIFY_MS || 30000);   // AIM тохиргоо өөрчлөгдсөн эсэхийг шалгах давтамж
// Round guard: Round_Start/Match_Start log мөрөөс хойш map-ын өөрийн командыг (point_servercommand) дарж AIM тохиргоог дахин тогтооно
const ARENA_GUARD_MS = Math.max(100, +process.env.ARENA_GUARD_MS || 300);
const ARENA_GUARD_CHECK_MS = Math.max(ARENA_GUARD_MS + 200, +process.env.ARENA_GUARD_CHECK_MS || 1500);
const ARENA_FILE = process.env.BERX_ARENA_STATE || path.join(__dirname, '.berx-arena-state.json');
let arena = { aim: null, snapshot: null, matchzyAutostart: null, workshop: null, log: null, result: null, matchType: 'casual' };
try { const saved = JSON.parse(fs.readFileSync(ARENA_FILE, 'utf8')); if (saved && typeof saved === 'object') arena = { ...arena, ...saved }; } catch (e) { /* анх удаа */ }
const saveArena = () => { try { fs.writeFileSync(ARENA_FILE, JSON.stringify(arena, null, 2)); } catch (e) { log('⚠ Arena төлөв хадгалагдсангүй:', e.message); } };
if (arena.aim) { state.mode = 'aim'; log(`AIM горим үргэлжилж байна: ${arena.aim.map} (${arena.aim.size}v${arena.aim.size}, ${arena.aim.weapon}, first to ${arena.aim.rounds})`); }
function arenaLogToken() { return arena && arena.log && arena.log.token; }
const logUri = () => `http://127.0.0.1:${CFG.eventsPort}/cs2log/${arena.log.token}`;
// Агентын бүтээсэн командыг л RCON руу (хэрэглэгчийн текст биш); ; болон мөр шилжилт хэзээ ч орохгүй
const safe = (cmd) => { if (!/^[\w .:"\-/]+$/.test(cmd)) throw new Error('Аюултай тэмдэгт: ' + cmd); return cmd; };
// AIM-ийн оноог CS2 log-оос авах: logaddress_add_http (зөвхөн 127.0.0.1). Өмнө log унтраалттай байсан бол буцахад унтраана.
async function startAimLog() {
  if (!arena.log) {
    const st = await rcon.exec('log').catch(() => '');
    arena.log = { token: crypto.randomBytes(12).toString('hex'), wasOn: /currently logging to/i.test(st) && !/not currently logging/i.test(st) };
  }
  await rcon.exec('log on');
  // ADR: "attacked" (damage) мөр log-д гарахын тулд mp_logdetail 3 (зөвхөн log-ийн тохиргоо, тоглоомд нөлөөгүй). Гарахад сэргээнэ.
  if (process.env.MATCH_DAMAGE_LOG !== '0' && arena.log.logdetail === undefined) {
    const v = arenaLib.parseCvar(await rcon.exec('mp_logdetail').catch(() => ''), 'mp_logdetail');
    arena.log.logdetail = /^[0-3]$/.test(String(v)) ? String(v) : null; saveArena();
    if (arena.log.logdetail !== null) await rcon.exec('mp_logdetail 3');
  }
  await rcon.exec(safe(`logaddress_add_http "${logUri()}"`));
}
function stopAimLogCommands() {
  if (!arena.log) return [];
  return [safe(`logaddress_del_http "${logUri()}"`), ...(/^[0-3]$/.test(String(arena.log.logdetail ?? '')) ? [`mp_logdetail ${arena.log.logdetail}`] : []), ...(arena.log.wasOn ? [] : ['log off'])];
}
// Log мөр бүр: round-ын оноо, тоглолт дууссан, дахин эхэлсэн
// Тоглолтын түүхэд өгөх AIM-ийн мэдээлэл (map дээр гарсан + тохиргоо хийгдэж/бэлэн үед л)
function aimCtx() {
  const w = arena.workshop, a = arena.aim; if (!a || !w || w.purpose !== 'aim' || !['configuring', 'ready'].includes(w.phase)) return null;
  const entry = wsEntry(a.map); if (!entry) return null;
  return { mode: a.size === 2 ? 'aim2v2' : 'aim1v1', map: state.map || entry.mapName, workshop_id: entry.workshopId, aim_weapon: a.weapon, target_rounds: a.rounds,
    ranked: a.ranked === true && a.rounds !== 10,
    guard: state.guard ? { ok: !!(state.guard.ok && state.guard.enforcing && !state.guard.cheats), version: state.guard.version, checkedAt: state.guard.checkedAt } : null };
}
function onCs2Log(body) {
  if (matchHistory) { try { matchHistory.onLog(body, { aim: aimCtx() }); } catch (e) { log('⚠ Тоглолтын түүх (log):', e.message); } }
  if (!arena.aim) return;
  let changed = false, guard = false;
  for (const line of String(body).split(/\r?\n/)) {
    const ev = arenaLib.parseLogLine(line); if (!ev) continue;
    if (ev.type === 'round') {
      if (arena.result) continue;                                    // дууссаны дараах round тоологдохгүй
      if (ev.ct !== null && ev.ct !== undefined) state.score = { ct: ev.ct, t: ev.t };
      state.phase = 'live'; changed = true;
      if (ev.draw) { arena.draws = (arena.draws || 0) + 1; saveArena(); const M = arenaLib.aimMaxRounds(arena.aim.rounds, arena.draws); rcon.send(safe(`mp_maxrounds ${M}`)); dbg(`draw round #${arena.draws} → mp_maxrounds ${M}`); }
      const r = arenaLib.resultOf(state.score, arena.aim.rounds);
      if (r) { arena.result = { ...r, rounds: arena.aim.rounds, at: Date.now(), names: teamNames() }; state.phase = 'finished'; log(`🏆 AIM дууслаа: ${r.winner} ${r.ct}:${r.t} (first to ${arena.aim.rounds})`); saveArena(); scheduleAimEnd(); }
    } else if (ev.type === 'gameover') {
      state.phase = 'finished'; changed = true; if (aimEndTimer) { clearTimeout(aimEndTimer); aimEndTimer = null; }
      if (!arena.result) { const r = arenaLib.resultOf(state.score, arena.aim.rounds); if (r) { arena.result = { ...r, rounds: arena.aim.rounds, at: Date.now(), names: teamNames() }; saveArena(); } }
    } else if (ev.type === 'restart') { state.score = { ct: 0, t: 0 }; arena.draws = 0; arena.result = null; state.phase = 'live'; changed = true; guard = true; }
    else if (ev.type === 'roundstart') { guard = true; enforceFF(); }
  }
  if (guard) scheduleGuard();
  if (changed) heartbeat().catch(() => {});
}
// Удаан илгээгдэх командын жагсаалтад mp_maxrounds-ыг ИЛГЭЭХ мөчид дахин тооцно — дундуур нь draw ирвэл хуучин утгаар дарахгүй.
const freshMax = (x) => (arena.aim && /^mp_maxrounds \d+$/.test(x) ? `mp_maxrounds ${arenaLib.aimMaxRounds(arena.aim.rounds, arena.draws)}` : x);
// First to N-д хүрсэн ч сервер (clinch-ээр) тоглолтыг дуусгаагүй бол (draw round-ын дараа гэх мэт) agent өөрөө дуусгана:
// ялагчийг чатад зарлаад warmup руу оруулна. Тоглолтын түүх: decided + warmup → completed.
let aimEndTimer = null;
const AIM_END_GRACE_MS = Math.max(500, +process.env.AIM_END_GRACE_MS || 6000);
function scheduleAimEnd() {
  if (aimEndTimer) clearTimeout(aimEndTimer);
  aimEndTimer = setTimeout(() => {
    aimEndTimer = null; const r = arena.result; if (!r || !arena.aim) return;
    log(`⏹ First to ${r.rounds} хүрсэн — тоглолтыг дуусгаж байна`);
    try { for (const x of [`say "BERX: ${r.winner === 'CT' ? 'CT' : 'T'} wins ${r.ct}:${r.t} - first to ${r.rounds}"`, 'mp_warmup_start']) rcon.send(safe(x)); }
    catch (e) { log('⚠ AIM дуусгах:', e.message); }
  }, AIM_END_GRACE_MS);
}
// Round guard: (1) ARENA_GUARD_MS-ийн дараа AIM convar-уудыг оноо тэглэхгүйгээр дахин тавина (sv_cheats 0 эхэнд),
// (2) ARENA_GUARD_CHECK_MS-д гол convar-уудыг буцааж уншина — map хожуу дарж бичсэн бол дахин тавина.
// Шинэ Round_Start бүр өөрийн guard-тай (өмнөх шалгалт хүлээгдэж байсан ч алгасахгүй).
// AIM-аас гарсан (aim_stop/changemap) бол тэр даруй зогсоно — competitive тохиргоог хэзээ ч дарж бичихгүй.
let guardTimer = null, guardCheckTimer = null, guardRunning = false, guardAgain = false, guardOff = false;
// AIM-аас гарч эхэлмэгц (сэргээлтийн командуудаас ӨМНӨ) guard болон drift шалгалтыг зогсооно —
// эс бөгөөс сэргээж буй competitive утгыг "өөрчлөгдсөн" гэж үзээд AIM утгаар дарах эрсдэлтэй.
function stopGuard() {
  guardOff = true;
  if (guardTimer) { clearTimeout(guardTimer); guardTimer = null; }
  if (guardCheckTimer) { clearTimeout(guardCheckTimer); guardCheckTimer = null; }
}
function scheduleGuard() {
  const w = arena.workshop;
  if (guardOff) return;
  // configuring/ready = сервер AIM map-аа мэдээлсэн. (configAt-ыг хүлээхгүй: mp_restartgame-ийн Round_Start түүнээс өмнө ирж болно)
  if (!arena.aim || !w || w.purpose !== 'aim' || !['configuring', 'ready'].includes(w.phase) || guardTimer) return;
  guardTimer = setTimeout(() => { guardTimer = null; runGuard().catch(e => dbg('guard', e.message)); }, ARENA_GUARD_MS);
}
async function runGuard() {
  if (guardOff) return;
  if (guardRunning) { guardAgain = true; return; }        // одоо тавьж байгаа бол дуусмагц дахин нэг удаа
  const aim = arena.aim; if (!aim) return;
  guardRunning = true;
  try {
    // Бүгдийг нэг дор (round 1с-ийн дотор амжина). Команд бүр safe()-ээр шалгагдана; ";" хэзээ ч ашиглахгүй.
    const cmds = arenaLib.aimGuard(aim, { draws: arena.draws }).map(safe);
    if (arena.aim !== aim || guardOff) return;
    for (const x of cmds) if (!rcon.send(freshMax(x))) throw new Error('RCON холбогдоогүй');
    if (arena.workshop) arena.workshop.guardAt = Date.now();
  } finally { guardRunning = false; }
  if (guardAgain) { guardAgain = false; return runGuard(); }
  if (guardCheckTimer) clearTimeout(guardCheckTimer);
  guardCheckTimer = setTimeout(() => { guardCheckTimer = null; checkGuard(aim).catch(e => dbg('guard check', e.message)); }, ARENA_GUARD_CHECK_MS - ARENA_GUARD_MS);
}
async function checkGuard(aim) {
  if (arena.aim !== aim || guardOff || guardRunning || guardTimer) return;   // шинэ guard хүлээгдэж байвал тэр нь шалгана
  const exp = arenaLib.aimExpect(aim, { draws: arena.draws }).required, bad = [];
  for (const k of arenaLib.GUARD_CHECK) {
    if (arena.aim !== aim || guardOff) return;
    const got = arenaLib.parseCvar(await rcon.exec(k).catch(() => ''), k);
    if (got === null || !sameVal(got, exp[k])) bad.push(`${k}=${got === null ? '?' : got}`);
  }
  if (!bad.length) return dbg('AIM guard OK');
  if (arena.aim !== aim || guardOff) return;
  log('⚠ Map-ын өөрийн тохиргоо AIM-ийг дарж бичлээ (' + bad.slice(0, 3).join(', ') + ') — дахин тогтооно');
  await runGuard();
}
const teamNames = () => ({ CT: state.players.filter(p => p.team === 'CT' && !p.bot).map(p => p.name).slice(0, 5), T: state.players.filter(p => p.team === 'T' && !p.bot).map(p => p.name).slice(0, 5) });
const needArena = () => { if (!arenaLib || !CATALOG.length) throw new Error('Agent дээр Workshop/AIM модуль алга — agent хавтсанд arena-modes.js, workshop-maps.json хуулаад agent-ийг дахин асаана уу'); };
// AIM горимд MatchZy-г сэрээх эсвэл тохиргоог эвдэх командууд
const AIM_BLOCKED = ['apply_teams', 'match_start', 'match_stop', 'knife', 'bot_add', 'warmup_start', 'series_load'];
const sameVal = (a, b) => (a !== null && a !== '' && b !== '' && !isNaN(a) && !isNaN(b)) ? Number(a) === Number(b) : String(a) === String(b);

async function startWorkshop(entry, purpose) {
  arena.workshop = { id: entry.id, workshopId: entry.workshopId, purpose, phase: 'requested', since: Date.now(), error: null, warning: null };
  saveArena();
  // Анх татахад сервер хэсэг хугацаанд хариу өгөхгүй байж болно — хариу хүлээхгүй, төлөвийг tick-ээр шалгана
  const out = await rcon.exec(`host_workshop_map ${entry.workshopId}`, 8000).catch(() => '');
  const err = arenaLib.workshopCommandError(out);
  if (err) { arena.workshop.phase = 'error'; arena.workshop.error = err; saveArena(); throw new Error(err); }
  // Файлын системээс шууд: .vpk алга = татаж байна, бий = ачаалж байна (сервер хариу өгөхийг хүлээхгүй)
  const files = arenaLib.workshopFiles(CFG.cs2Dir, entry.workshopId);
  if (files) { arena.workshop.phase = files.installed ? 'loading' : 'downloading'; if (files.installed) arena.workshop.loadingAt = Date.now(); }
  arena.workshop.updatedAt = Date.now(); saveArena();
  log(`⇣ Workshop ${entry.workshopId} (${entry.mapName}) ${files && !files.installed ? 'татаж' : 'ачаалж'} байна...`);
  return out;
}
// Competitive руу буцах: snapshot сэргээх + MatchZy-ийн анхны autostart горим (map солихоос ӨМНӨ)
function leaveAimCommands() {
  if (!arena.aim) return [];
  stopGuard();
  const cmds = [...stopAimLogCommands(), ...arenaLib.restoreCommands(arena.snapshot)];
  if (state.matchzy || arena.matchzyAutostart !== null) cmds.push(`matchzy_autostart_mode ${[0, 1, 2].includes(arena.matchzyAutostart) ? arena.matchzyAutostart : 1}`);
  // Ranked AIM-ийн BERX Guard хамгаалалтыг унтраана (Competitive/Practice-д нөлөөлөхгүй).
  // Кэш "унтраалттай" гэж харуулсан ч плагин суусан бол заавал илгээнэ (кэш хуучирсан байж болно; idempotent).
  if (state.guard && state.guard.version) { cmds.push('css_berx_guard_off'); state.guard.enforcing = false; }
  return cmds;
}
function clearAim() {
  stopGuard(); guardOff = false;   // arena.aim = null болсны дараа guard өөрөө идэвхгүй
  arena = { aim: null, snapshot: null, matchzyAutostart: null, workshop: null, log: null, result: null, matchType: arena.matchType === 'ranked' ? 'ranked' : 'casual', ff: arena.ff };
  state.mode = 'competitive'; saveArena();
}
// Readback: бодит утгыг серверээс уншиж шалгана. required бүгд таарвал ok. optional таараагүйг жагсаана.
async function verifyAim() {
  const exp = arenaLib.aimExpect(arena.aim, { draws: arena.draws });
  const bad = [], badOpt = [];
  for (const [k, v] of Object.entries(exp.required)) {
    const got = arenaLib.parseCvar(await rcon.exec(k).catch(() => ''), k);
    if (got === null || !sameVal(got, v)) bad.push(`${k}=${got === null ? '?' : got} (хүлээгдсэн ${v})`);
  }
  for (const [k, v] of Object.entries(exp.optional)) {
    const got = arenaLib.parseCvar(await rcon.exec(k).catch(() => ''), k);
    if (got === null || !sameVal(got, v)) badOpt.push(k);
  }
  if (bad.length) dbg('AIM шалгалт:', bad.join(', '));
  return { ok: !bad.length, bad, badOpt };
}
async function applyAimConfig(opts = {}) {
  // Шинэ тоглолт (restart): тоолуурыг командуудаас ӨМНӨ тэглэнэ — mp_restartgame-ийн дараа шууд тоглогдсон draw-ыг устгахгүй
  if (opts.restart !== false) { arena.result = null; arena.draws = 0; state.score = { ct: 0, t: 0 }; }
  for (const x of arenaLib.aimConfig(arena.aim, { draws: opts.restart === false ? arena.draws : 0, restart: opts.restart })) {
    if (guardOff || !arena.aim) return;                  // AIM-аас гарч эхэлсэн — competitive сэргээлтийг дарахгүй
    await rcon.exec(safe(opts.restart === false ? freshMax(x) : x));
  }
  arena.workshop.configAt = Date.now();
  log(`✓ AIM тохиргоо: ${arena.aim.size}v${arena.aim.size}, ${arenaLib.WEAPON_LABELS[arena.aim.weapon]}, first to ${arena.aim.rounds}${opts.restart === false ? ' (дахин хэрэгжүүлэв, оноо хэвээр)' : ''}`);
}
// optional readback-ийн дүнгээр: equipment reset алга бол анхааруулга
async function handleOptional(badOpt) {
  const w = [];
  if (badOpt.includes('mp_equipment_reset_rounds')) w.push('mp_equipment_reset_rounds-ийг сервер хүлээж аваагүй — амьд үлдсэн тоглогчийн сум round бүр бүрэн дүүрэхгүй байж болно');
  return { warning: w.join(' · ') || null };
}
// Ranked AIM: BERX Guard-ийг ЯГ ОДОО эерэгээр баталгаажуулна: ok + асаалт + enforcing=1 + cheats=0 (дахин уншиж шалгана).
// Аль нэг нь бүтэлгүйтвэл Ranked AIM эхлэхгүй (Casual AIM хэвийн). Хамгаалалтыг тойрох зам байхгүй.
class GuardError extends Error {}
async function requireGuard() {
  const why = (g) => `${guardClient.MESSAGES[g.state] || g.state}${g.error ? ' — ' + g.error : ''}`;
  let g = await checkBerxGuard();
  if (!g.ok) throw new GuardError(`BERX Guard баталгаажсангүй: ${why(g)} — Ranked AIM боломжгүй. Casual-аар эхлүүлнэ үү.`);
  g = await checkBerxGuard('css_berx_guard_on');          // зөвхөн Ranked AIM-ийн үед хамгаалалт асаана
  if (guardClient.enforced(g)) g = await checkBerxGuard();  // асаасны дараа тусад нь дахин уншиж батална
  if (!guardClient.enforced(g)) {
    await checkBerxGuard('css_berx_guard_off').catch(() => {});
    throw new GuardError(`BERX Guard хамгаалалт баталгаажсангүй (${g.ok ? `enforcing=${g.enforcing ? 1 : 0}, sv_cheats=${g.cheats ? 1 : 0}` : why(g)}) — Ranked AIM боломжгүй`);
  }
  lastGuardUpkeep = Date.now();
}
// Ranked AIM-аас гарах / Casual болоход хамгаалалтыг унтраана (Practice горимын sv_cheats 1-д саад болохгүй)
async function releaseGuard() {
  if (!state.guard || !state.guard.version) return;              // плагин суугаагүй
  if (state.guard.ok && state.guard.enforcing === false) return; // аль хэдийн унтраалттай (баталгаатай уншилт)
  await checkBerxGuard('css_berx_guard_off').catch(() => {});
}
// Ranked AIM явагдаж байхад (map ачаалал, round эхлэл, MatchZy/cfg) хамгаалалт асаалттай хэвээр эсэхийг 15с тутам шалгана
let lastGuardUpkeep = 0;
async function guardUpkeep(force = false) {
  if (!(arena.aim && arena.aim.ranked) || workshopBusy() || (!force && Date.now() - lastGuardUpkeep < 15000)) return;
  lastGuardUpkeep = Date.now();
  let g = await checkBerxGuard();
  if (g.ok && !g.enforcing) {
    log('⚠ BERX Guard Ranked AIM-ийн үед унтарсан байна (плагин дахин ачаалагдсан?) — дахин асаана');
    g = await checkBerxGuard('css_berx_guard_on');
  }
  if (!guardClient.enforced(g)) {
    log('⚠ BERX Guard баталгаажихгүй байна — энэ Ranked AIM тоглолт BRP авахгүй (' + (g.error || `enforcing=${g.enforcing ? 1 : 0} cheats=${g.cheats ? 1 : 0}`) + ')');
    if (matchHistory && matchHistory.markGuardLost) matchHistory.markGuardLost(Date.now());
  }
}
const ARENA_HANDLERS = {
  // Competitive-ийн дараагийн тоглолтын төрөл. going_live-д түгжигдэнэ; явж буй тоглолтын төрөл өөрчлөгдөхгүй.
  async match_type(a) {
    arena.matchType = a.value === 'ranked' ? 'ranked' : 'casual'; saveArena();
    return { output: `Дараагийн Competitive тоглолт: ${arena.matchType === 'ranked' ? 'Чансаатай (Ranked)' : 'Энгийн (Casual)'}` };
  },
  async aim_start(a) {
    needArena();
    const entry = wsEntry(a.map);
    if (!entry || entry.category !== 'aim') throw new Error(`AIM map "${a.map}" agent-ийн workshop-maps.json-д алга — файлаа шинэчилнэ үү`);
    const s = arenaLib.aimSettings(a, entry);
    const ranked = a.ranked === true && s.rounds !== 10;           // First to 10 хэзээ ч Ranked биш
    if (ranked) await requireGuard(); else await releaseGuard();
    guardOff = false;
    if (!arena.aim) {
      // Анх AIM-д орох: одоогийн серверийн тохиргоог хадгална (буцахад сэргээнэ)
      arena.snapshot = await arenaLib.readSnapshot((c) => rcon.exec(c));
      arena.matchzyAutostart = state.matchzy ? arenaLib.readMatchzyAutostart(CFG.cs2Dir) : null;
      if (arena.snapshot.fallback.length) log('⚠ Зарим convar-ыг уншиж чадсангүй, competitive анхдагч утгаар сэргээнэ:', arena.snapshot.fallback.join(', '));
      if (state.matchzy) { await rcon.exec('css_restart'); await rcon.exec('matchzy_autostart_mode 0'); }
    }
    await rcon.exec('game_type 0'); await rcon.exec('game_mode 1');
    arena.aim = { map: entry.id, ...s, since: Date.now(), ranked };
    arena.result = null;
    await startAimLog();
    state.mode = 'aim'; state.phase = 'warmup'; state.score = null;
    const wf = arenaLib.workshopFiles(CFG.cs2Dir, entry.workshopId);
    if (arenaLib.isOnMap(state.map, entry, wf ? wf.names : []) && state.statusOk) {
      arena.workshop = { id: entry.id, workshopId: entry.workshopId, purpose: 'aim', phase: 'configuring', since: Date.now(), onMapAt: Date.now() - 3000, error: null, warning: null };
      saveArena();
      return { output: `${entry.mapName} аль хэдийн ачаалагдсан — AIM тохиргоог хэрэгжүүлж байна` };
    }
    saveArena();
    await startWorkshop(entry, 'aim');
    return { output: `host_workshop_map ${entry.workshopId} илгээгдлээ — татаж/ачаалж байна. "Бэлэн" төлөв сервер map-аа мэдээлсний дараа л гарна.` };
  },
  async aim_rematch(a) {
    needArena();
    if (!arena.aim) throw new Error('AIM горим идэвхгүй байна');
    const w = arena.workshop, entry = wsEntry(arena.aim.map), wf = arenaLib.workshopFiles(CFG.cs2Dir, entry.workshopId);
    const onMapNow = arenaLib.isOnMap(state.map, entry, wf ? wf.names : []);
    if (!w || !(['ready', 'configuring'].includes(w.phase) || (w.phase === 'error' && onMapNow))) throw new Error('AIM map хараахан бэлэн болоогүй байна');
    // Шинэ тохиргоо/төрлийг эхлээд тооцоолж, Guard баталгаажсаны ДАРАА л хэрэгжүүлнэ
    // (татгалзсан Ranked rematch нь өмнөх төлөвийг "ranked" болгож үлдээх ёсгүй).
    const next = a && a.size !== undefined ? arenaLib.aimSettings(a, entry) : {};
    const rounds = next.rounds !== undefined ? next.rounds : arena.aim.rounds;
    let ranked = a && typeof a.ranked === 'boolean' ? a.ranked : arena.aim.ranked === true;   // тодорхой ирвэл түүгээр, үгүй бол өмнөхийг
    if (rounds === 10) ranked = false;                                                     // First to 10 → Casual
    if (ranked) await requireGuard(); else await releaseGuard();
    Object.assign(arena.aim, next); arena.aim.ranked = ranked;
    guardOff = false;
    w.error = null; w.warning = null; w.verified = false;
    await startAimLog();
    await applyAimConfig();                       // mp_restartgame 1 → оноо 0:0, сонгосон тохиргоогоор
    w.phase = 'configuring'; w.onMapAt = Date.now() - 3000; saveArena();
    return { output: `Дахин эхэллээ: ${arena.aim.size}v${arena.aim.size}, ${arenaLib.WEAPON_LABELS[arena.aim.weapon]}, first to ${arena.aim.rounds} · ${arena.aim.ranked ? 'Чансаатай' : 'Энгийн'}` };
  },
  async aim_stop(a) {
    await releaseGuard();
    const cmds = leaveAimCommands();
    for (const x of cmds) await rcon.exec(x);
    const restored = !!arena.aim;
    clearAim();
    const change = HANDLERS.changemap({ map: a.map });
    return { cmds: change, output: restored ? `Өмнөх серверийн тохиргоо (${cmds.length} команд) сэргээгдэж, Competitive руу буцлаа` : 'Competitive' };
  },
  async workshop_map(a) {
    needArena();
    const entry = wsEntry(a.map);
    if (!entry || entry.category !== 'competitive') throw new Error(`Workshop map "${a.map}" agent-ийн workshop-maps.json-д алга`);
    for (const x of leaveAimCommands()) await rcon.exec(x);
    if (arena.aim) clearAim();
    state.score = null; state.phase = 'warmup';
    await startWorkshop(entry, 'map');
    return { output: `host_workshop_map ${entry.workshopId} илгээгдлээ — татаж/ачаалж байна` };
  }
};

// Tick бүрт: Workshop ачаалалтын явц, AIM тохиргоо хэрэгжүүлэх/шалгах (сервер өөрөө батлахыг хүлээнэ)
async function arenaTick() {
  await guardUpkeep();
  const w = arena.workshop; if (!w || !arenaLib) return;
  if (arena.aim && guardOff) return;                     // AIM-аас гарч байна (сэргээлт явагдаж байна)
  const entry = wsEntry(w.id); if (!entry) return;
  const now = Date.now(), before = JSON.stringify(w);
  const files = arenaLib.workshopFiles(CFG.cs2Dir, entry.workshopId);
  const onMap = state.online && state.statusOk && arenaLib.isOnMap(state.map, entry, files ? files.names : []);
  if (['requested', 'downloading', 'loading', 'configuring'].includes(w.phase)) {
    let configVerified = false;
    if (onMap && w.purpose === 'aim' && arena.aim) {
      w.onMapAt = w.onMapAt || now;
      if (w.runtimeMap !== state.map) { w.runtimeMap = state.map; log(`✓ Сервер map-аа мэдээллээ: ${state.map}`); }
      // MatchZy sleep.cfg / gamemode cfg map эхэлснээс ~1с дараа ажилладаг → 3с хүлээгээд AIM тохиргоо
      // Ranked: map ачаалагдсаны дараа (плагин дахин ачаалагдсан байж болно) тоглолт эхлэхээс ӨМНӨ Guard-ийг дахин баталгаажуулна
      if (now - w.onMapAt >= 3000 && (!w.configAt || (now - w.configAt > 20000 && !w.verified))) { await guardUpkeep(true); await applyAimConfig(); }
      if (w.configAt && now - w.configAt >= 1000) {
        const v = await verifyAim();
        if (v.ok) {
          const o = await handleOptional(v.badOpt);
          if (!o.reapplied) { configVerified = w.verified = true; w.warning = o.warning || null; }
        } else if (now - w.configAt >= ARENA_GUARD_CHECK_MS && now - w.onMapAt <= ARENA_CONFIG_TIMEOUT_MS && !guardRunning) {
          // Map-ын өөрийн команд (эсвэл MatchZy) дарж бичсэн — log ирээгүй байсан ч оноо тэглэхгүйгээр шууд дахин тогтооно
          await runGuard();
        } else if (now - w.onMapAt > ARENA_CONFIG_TIMEOUT_MS) {
          // Map ачаалагдсан ч тохиргоо баталгаажаагүй → "Бэлэн" ГЭЖ ХЭЛЭХГҮЙ
          w.phase = 'error'; w.error = 'Map ачаалагдсан боловч AIM тохиргоо баталгаажсангүй: ' + v.bad.slice(0, 4).join(', ') + ' — «Дахин тоглох» дарж дахин оролдоно уу';
        }
      }
    } else if (onMap) configVerified = true;
    if (w.phase !== 'error') Object.assign(w, arenaLib.nextPhase(w, { now, onMap, files, rconOk: state.online && state.statusOk, configVerified }));
    if (w.phase === 'ready') { w.verified = false; if (w.purpose === 'aim') { state.phase = 'live'; state.score = state.score || { ct: 0, t: 0 }; } log(`✓ Workshop map бэлэн: ${state.map}`); }
    if (w.phase === 'error') log('✖ Workshop:', w.error);
  } else if (w.phase === 'ready' && w.purpose === 'aim' && arena.aim && state.statusOk) {
    if (!onMap) { w.phase = 'error'; w.error = `Сервер өөр map руу шилжсэн (${state.map || '?'}) — AIM-ийг дахин эхлүүлэх эсвэл Competitive руу буцна уу`; log('⚠', w.error); }
    else if (now - (w.lastVerify || 0) > ARENA_VERIFY_MS) {
      w.lastVerify = now;
      const v = await verifyAim();
      // MatchZy/cfg тохиргоог дарж бичсэн бол дахин хэрэгжүүлнэ — тоглолтын оноог ТЭГЛЭХГҮЙ
      if (!v.ok) { log('⚠ AIM тохиргоо өөрчлөгдсөн байна (' + v.bad.slice(0, 3).join(', ') + ') — дахин хэрэгжүүлнэ'); await applyAimConfig({ restart: false }); }
    }
  }
  if (JSON.stringify(w) !== before) { w.updatedAt = now; saveArena(); }
}
function arenaStatus() {
  if (!arenaLib) return undefined;
  const w = arena.workshop;
  return {
    mode: arena.aim ? 'aim' : 'competitive',
    aim: arena.aim ? { map: arena.aim.map, size: arena.aim.size, weapon: arena.aim.weapon, rounds: arena.aim.rounds, since: arena.aim.since, ranked: arena.aim.ranked === true } : null,
    workshop: w ? { id: w.id, workshopId: w.workshopId, purpose: w.purpose, phase: w.phase, error: w.error || null, warning: w.warning || null, since: w.since, updatedAt: w.updatedAt || w.since, runtimeMap: w.runtimeMap || null } : null,
    result: arena.result || null,
    installed: Object.fromEntries(CATALOG.map(m => { const f = arenaLib.workshopFiles(CFG.cs2Dir, m.workshopId); return [m.id, f ? f.installed : null]; })),
    catalog: CATALOG.map(m => m.id)
  };
}

async function runCommand(c) {
  try {
    let cmds, note = '';
    if (arena.aim && AIM_BLOCKED.includes(c.type)) throw new Error('AIM горимд энэ команд боломжгүй (MatchZy унтсан байна) — эхлээд Competitive руу буцна уу');
    let pre = [];
    // AIM-аас өөр map/горим руу шилжвэл өмнөх тохиргоог ЭХЛЭЭД сэргээнэ
    if (arena.aim && (c.type === 'changemap' || c.type === 'mode')) { pre = leaveAimCommands(); clearAim(); note = 'AIM-аас гарч өмнөх тохиргоог сэргээлээ. '; }
    else if ((c.type === 'changemap' || c.type === 'mode') && state.guard && state.guard.version) pre = ['css_berx_guard_off'];   // кэшээс үл хамааран (idempotent)   // Practice/Competitive-д Guard унтраалттай
    if (c.type === 'apply_teams') cmds = writeMatchConfig();
    else if (SERIES_HANDLERS[c.type]) cmds = await SERIES_HANDLERS[c.type](c.args || {});
    else if (ARENA_HANDLERS[c.type]) { const r = await ARENA_HANDLERS[c.type](c.args || {}); cmds = r.cmds || []; note += r.output || ''; }
    else { const h = HANDLERS[c.type]; if (!h) throw new Error('Зөвшөөрөгдөөгүй команд: ' + c.type); cmds = await h(c.args || {}); }
    let out = '';
    // AIM-аас гарах сэргээлт (agent өөрөө бүтээсэн, log хаяг "/" агуулна) → safe() шалгалт; бусад команд хуучин дүрмээрээ
    for (const x of pre) await rcon.exec(safe(x));
    for (const x of cmds) { if (!/^[\w .:"\-]+$/.test(x)) throw new Error('Аюултай тэмдэгт'); out += (await rcon.exec(x)).slice(0, 300); }
    if (c.type === 'apply_teams') state.appliedTeamsVersion = lastTeams.version;
    if (/Unknown command/i.test(out)) throw new Error('Сервер командыг танихгүй байна: ' + out.trim().slice(0, 160));
    if (/changelevel failed|failed to load|map not found|not found on server|invalid map/i.test(out)) throw new Error('Map ачаалагдсангүй: ' + out.trim().slice(0, 160));
    log('✓', c.type, JSON.stringify(c.args || {}));
    state.lastSettingsAt = 0;
    return { ok: true, output: (note ? note + (out.trim() ? ' · ' : '') : '') + out.trim().slice(0, 500 - note.length) };
  } catch (e) {
    // Командын түвшний татгалзал (жишээ нь Ranked AIM-д Guard баталгаажаагүй) нь agent/серверийн эвдрэл БИШ.
    // "✖" тэмдэг launcher-т "Agent Error / SERVER OFFLINE" гэж харагддаг тул энд "⚠" ашиглана.
    log('⚠ Команд амжилтгүй:', c.type, '—', e.message);
    if (state.guard && state.guard.version && !state.guard.ok) state.lastPluginCheck = 0;   // дараагийн tick-т Guard төлөвийг дахин унших
    return { ok: false, output: e.message };
  }
}

/* ---------- сайттай харилцах ---------- */
// Vercel Preview (Deployment Protection): VERCEL_AUTOMATION_BYPASS_SECRET тохируулсан бол ЗӨВХӨН production бус
// *.vercel.app хаяг руу bypass header илгээнэ. Нэвтрэх хуудас руу redirect хийвэл алдаа гэж үзнэ.
const PRODUCTION_SITE = 'https://berx-cs2-crew.vercel.app';
const IS_PREVIEW = CFG.site !== PRODUCTION_SITE && /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(CFG.site);
const PREVIEW_HEADERS = IS_PREVIEW && process.env.VERCEL_AUTOMATION_BYPASS_SECRET ? { 'x-vercel-protection-bypass': process.env.VERCEL_AUTOMATION_BYPASS_SECRET } : {};
async function api(pathname, body) {
  const r = await fetch(CFG.site + '/api/server/agent/' + pathname, {
    method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + CFG.secret, 'Content-Type': 'application/json', 'User-Agent': 'berx-agent/' + VERSION, ...PREVIEW_HEADERS },
    body: body ? JSON.stringify(body) : undefined, redirect: IS_PREVIEW ? 'error' : 'follow', signal: AbortSignal.timeout(15000)
  });
  if (r.status === 401) throw new Error('Сайт agent-ийг танихгүй байна — SERVER_AGENT_SECRET Vercel дээрхтэй таарахгүй байна');
  if (!r.ok) throw new Error('Сайт ' + r.status);
  return r.json();
}
async function heartbeat() {
  const humans = state.players.filter(p => !p.bot);
  return api('heartbeat', {
    online: state.online, map: state.map, mode: state.mode, phase: state.phase, score: state.score, paused: !!state.paused,
    players: state.players, maxPlayers: CFG.maxPlayers, address: CFG.publicAddress || null, hostname: state.hostname,
    matchzy: state.matchzy, appliedTeamsVersion: state.appliedTeamsVersion, settings: state.settings, agentVersion: VERSION, humans: humans.length, mapsAvailable: mapsAvailable(),
    skins: skins && skins.enabled ? skins.status() : undefined,
    arena: arenaStatus(),
    matchType: arena.matchType === 'ranked' ? 'ranked' : 'casual', guard: state.guard,
    series: seriesRunner ? seriesRunner.status() : null
  });
}

const access = createAccess({
  cs2Dir: CFG.cs2Dir, log, send: (cmd) => rcon.exec(cmd),
  kick: async (p, why) => {
    await rcon.exec(`say [BERX] ${String(p.name || '').replace(/[";]/g, '').slice(0, 32)} — ${why}.${/бүртгэлгүй/.test(why) ? ' Сайтад бүртгүүлж Steam-ээ холбоно уу.' : ''}`);
    for (const c of await HANDLERS.kick({ steamId: p.steamId })) await rcon.exec(c);
  }
});
let busy = false, lastErr = '', lastHeartbeatAt = 0, hbInFlight = false;
// RCON уншилт удааширсан үед ч (timeout, map ачаалал) сайт руу heartbeat тасралтгүй явна → "SERVER OFFLINE" гэж буруу харагдахгүй
async function sendHeartbeat() {
  if (hbInFlight) return; hbInFlight = true;
  try { await heartbeat(); lastHeartbeatAt = Date.now(); } finally { hbInFlight = false; }
}
setInterval(() => { if (busy && Date.now() - lastHeartbeatAt > Math.max(10000, CFG.pollMs * 2)) sendHeartbeat().catch(() => {}); }, 3000).unref();
async function tick() {
  if (busy) return; busy = true;
  try {
    state.online = await ensureRcon();
    if (state.online) {
      try {
        state.statusOk = await readStatus();
        // Сервер завгүй (Workshop татаж/ачаалж) үед удаан уншилтуудыг алгасна — heartbeat хоцрохгүй
        if (state.statusOk) {
          if (Date.now() - state.lastPluginCheck > 60e3) { await checkPlugins(); state.lastPluginCheck = Date.now(); }
          if (!state.lastMapCheck || Date.now() - state.lastMapCheck > 600e3) { await checkMaps(); state.lastMapCheck = Date.now(); }
          if (Date.now() - state.lastSettingsAt > 30e3) { await readSettings(); state.lastSettingsAt = Date.now(); }
        } else state.players = [];
      } catch (e) { log('⚠ Төлөв уншихад алдаа:', e.message); }
    } else { state.players = []; state.statusOk = false; }
    try { await arenaTick(); } catch (e) { log('⚠ Workshop/AIM:', e.message); }
    if (matchHistory) { try { matchHistory.tick({ players: state.statusOk ? state.players : [], map: state.statusOk ? state.map : null, online: state.online, aim: !!arena.aim }); } catch (e) { log('⚠ Тоглолтын түүх:', e.message); } }
    await sendHeartbeat();
    const poll = await api('poll');
    if (poll.teams) lastTeams = { teams: poll.teams, version: poll.teamsVersion };
    latestSeries = poll.series || null;
    // Серверийн хандалт (whitelist / FACEIT cheat-ban) — RCON холбогдсон, status уншигдсан үед л
    if (poll.access && state.online && state.statusOk) { try { await access.apply(poll.access, state.players, state.map); } catch (e) { log('⚠ Серверийн хандалт:', e.message); } }
    let arenaCmd = false;
    for (const c of poll.commands || []) {
      const res = state.online ? await runCommand(c) : { ok: false, output: 'Сервер offline (RCON холбогдоогүй)' };
      await api('result', { id: c.id, ...res });
      if (ARENA_HANDLERS[c.type] || c.type === 'changemap' || c.type === 'mode') arenaCmd = true;
    }
    // Workshop/AIM эхэлсэн бол сайт шууд мэдэх ёстой (татах үед сервер удаан хариу өгөхгүй байж болно)
    if (arenaCmd) await sendHeartbeat().catch(() => {});
    if (lastErr) { log('✓ Сайттай холболт сэргэлээ'); lastErr = ''; }
  } catch (e) { if (e.message !== lastErr) log('✖', e.message); lastErr = e.message; }
  finally { busy = false; }
}

/* ---------- Тоглолтын түүх (MATCH_HISTORY=0 бол унтраалттай) ---------- */
// Хариуны статусыг буцаана (алдаа шидэхгүй) — дараалал 2xx/4xx/5xx-ийг өөрөөр шийднэ
async function postMatch(match) {
  const r = await fetch(CFG.site + '/api/server/agent/matches', {
    method: 'POST', headers: { Authorization: 'Bearer ' + CFG.secret, 'Content-Type': 'application/json', 'User-Agent': 'berx-agent/' + VERSION, ...PREVIEW_HEADERS },
    body: JSON.stringify({ match }), redirect: IS_PREVIEW ? 'error' : 'follow', signal: AbortSignal.timeout(15000)
  });
  return { status: r.status, error: r.ok ? '' : (await r.text().catch(() => '')).slice(0, 200) };
}
let matchHistory = null;
try { matchHistory = require('./match-history').createMatchHistory({ env: process.env, version: VERSION, log, send: postMatch }); if (!matchHistory.enabled) matchHistory = null; }
catch (e) { log('✖ Тоглолтын түүхийн модуль ачаалагдсангүй:', e.message); }

/* ---------- SKIN INVENTORY синк (заавал биш, анхдагчаар унтраалттай) ---------- */
let skins = null;
try {
  const { createSkinsSync } = require('./skins-sync');
  skins = createSkinsSync({ env: process.env, api: (p, body) => api(p, body), rconExec: (c) => rcon.exec(c), getPlayers: () => state.players, log });
  if (skins.enabled) setInterval(() => { skins.tick().catch(e => log('✖ Skins:', e.message)); }, skins.pollMs || 10000).unref();
} catch (e) { if (process.env.SKINS_SYNC_ENABLED === '1') log('✖ Skins модуль ачаалагдсангүй:', e.message); }

log(`BERX Agent v${VERSION} → ${CFG.site}`);
log(`RCON ${CFG.rconHost}:${CFG.rconPort} · public: ${CFG.publicAddress || '(тохируулаагүй)'} · CS2_DIR: ${CFG.cs2Dir || '(тохируулаагүй)'}`);
tick(); setInterval(tick, CFG.pollMs);
let stopping = false;
const bye = async () => {
  if (stopping) return; stopping = true;
  log('Зогсож байна... (сайтад offline илгээнэ)'); state.online = false; state.players = [];
  if (matchHistory) matchHistory.save();
  try { await Promise.race([heartbeat(), new Promise(r => setTimeout(r, 5000))]); } catch (e) { /* ignore */ }
  process.exit(0);
};
process.on('SIGINT', bye); process.on('SIGTERM', bye);

/* BERX ARENA Launcher-ийн аюулгүй зогсоох дохио: agent хавтсанд ".berx-stop" файл үүсвэл зогсоно */
const STOP_FILE = process.env.BERX_AGENT_STOP_FILE || path.join(__dirname, '.berx-stop');
try { fs.unlinkSync(STOP_FILE); } catch (e) { /* хуучин дохио */ }
setInterval(() => { if (fs.existsSync(STOP_FILE)) { try { fs.unlinkSync(STOP_FILE); } catch (e) { /* ignore */ } log('Launcher-ээс зогсоох дохио ирлээ'); bye(); } }, 1000).unref();

module.exports = { Rcon, HANDLERS, ARENA_HANDLERS, steam64, normTeam };

