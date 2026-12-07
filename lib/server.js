/* =========================================================
 * BERX ARENA — CS2 private server bridge (server тал)
 * ---------------------------------------------------------
 *  Сайт (Vercel)  ⇄  Supabase  ⇄  BERX Agent (таны Windows PC)  ⇄  CS2 (RCON)
 *
 *  • Agent нь зөвхөн ГАДАГШ HTTPS хүсэлт илгээнэ (Vercel рүү). Сайт руу порт
 *    нээх шаардлагагүй, RCON нууц үг хэзээ ч сайт/Supabase-д очихгүй.
 *  • Agent ⇄ сайт: Authorization: Bearer <SERVER_AGENT_SECRET>
 *  • Admin команд: зөвхөн allowlist-д байгаа төрөл, утгын хязгаартай.
 *    Agent мөн өөрийн allowlist-ээр дахин шалгана (давхар хамгаалалт).
 *  • Сервер холбогдоогүй / heartbeat 25с-ээс хуучин бол Offline. Хуурамч
 *    online төлөв, тоглогч, ping ХЭЗЭЭ Ч үүсгэхгүй.
 * ========================================================= */
'use strict';
const crypto = require('crypto');
const db = require('./db');
const ranking = require('./ranking');
const series = require('./series');   // BERX TOURNAMENT: BO1/BO3/BO5, баг, ахлагч, map veto
// Workshop map catalog + AIM горимын allowlist — agent-тай ЯГ ижил файл/дүрэм (agent/workshop-maps.json)
const arena = require('../agent/arena-modes');
const CATALOG = arena.loadCatalog(require.resolve('../agent/workshop-maps.json'));
const AIM_MAPS = CATALOG.filter(m => m.category === 'aim').map(m => m.id);
const WS_COMP_MAPS = CATALOG.filter(m => m.category === 'competitive').map(m => m.id);
const AIM_BLOCKED = ['apply_teams', 'match_start', 'match_stop', 'knife', 'bot_add', 'warmup_start', 'series_load'];

const MAPS = ['mirage', 'dust2', 'inferno', 'nuke', 'ancient', 'anubis', 'cache'];
const TEAM_CAP = { CT: 5, T: 5, SPEC: 10 };
const STALE_MS = 25e3;
const now = () => Date.now();
const uid = () => crypto.randomUUID();
const isSteam = (s) => /^7656119\d{10}$/.test(String(s || ''));

/* ---------- Admin командын allowlist ---------- */
const int = (min, max) => (v) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < min || n > max) throw new Error(`Утга ${min}–${max} хооронд байх ёстой`); return n; };
const bool = (v) => v === true || v === 1 || v === '1' || v === 'true';
const oneOf = (list) => (v) => { if (!list.includes(v)) throw new Error('Зөвшөөрөгдөөгүй утга'); return v; };
const optBool = (v) => (v === undefined || v === null || v === '' ? undefined : bool(v));   // байхгүй = agent одоогийн утгыг хадгална (rematch)
const oneOfNum = (list) => (v) => { const n = Number(v); if (!list.includes(n)) throw new Error('Зөвшөөрөгдөөгүй утга'); return n; };
const COMMANDS = {
  changemap: { args: { map: oneOf(MAPS) }, label: 'Map солих' },
  mode: { args: { value: oneOf(['competitive', 'wingman', '1v1', 'practice']) }, label: 'Тоглоомын горим' },
  roundtime: { args: { value: int(1, 60) }, label: 'Round time (мин)' },
  maxrounds: { args: { value: int(1, 60) }, label: 'Max rounds' },
  startmoney: { args: { value: int(0, 60000) }, label: 'Start money' },
  freezetime: { args: { value: int(0, 60) }, label: 'Freeze time (сек)' },
  friendlyfire: { args: { value: bool }, label: 'Friendly fire' },
  overtime: { args: { value: bool }, label: 'Overtime' },
  knife: { args: { value: bool }, label: 'Knife round' },
  infinite_ammo: { args: { value: bool }, label: 'Infinite ammo' },
  bot_add: { args: { team: oneOf(['CT', 'T']) }, label: 'Bot нэмэх' },
  bot_kick: { args: {}, label: 'Bot хасах' },
  warmup_start: { args: {}, label: 'Warmup эхлүүлэх' },
  warmup_end: { args: {}, label: 'Warmup дуусгах' },
  match_start: { args: {}, label: 'Match эхлүүлэх' },
  match_restart: { args: {}, label: 'Match restart' },
  match_stop: { args: {}, label: 'Match түр зогсоох (pause)' },
  kick: { args: { steamId: (v) => { if (!isSteam(v)) throw new Error('SteamID64 буруу'); return String(v); } }, label: 'Kick' },
  apply_teams: { args: {}, label: 'Багийг серверт хэрэгжүүлэх' },
  // BERX TOURNAMENT: цувралыг серверт ачаалах (agent сүүлийн poll-ын цувралаар; ID таарах ёстой) / цуцлах
  series_load: { args: { id: (v) => { if (!/^[0-9a-f-]{36}$/.test(String(v || ''))) throw new Error('Цувралын ID буруу'); return String(v); } }, label: 'Цувралыг серверт ачаалах' },
  series_cancel: { args: {}, label: 'Цуврал цуцлах' },
  // Workshop + AIM 1V1 (map/зэвсэг/хэмжээ/round бүгд allowlist)
  aim_start: { args: { map: oneOf(AIM_MAPS), size: oneOfNum(arena.SIZES), weapon: oneOf(Object.keys(arena.WEAPONS)), rounds: oneOfNum(arena.ROUNDS), ranked: bool }, label: 'AIM 1V1 эхлүүлэх' },
  aim_rematch: { args: { size: oneOfNum(arena.SIZES), weapon: oneOf(Object.keys(arena.WEAPONS)), rounds: oneOfNum(arena.ROUNDS), ranked: optBool }, label: 'AIM дахин тоглох' },
  // Competitive-ийн дараагийн тоглолтын төрөл (going_live-д agent түгжинэ; тоглолт явж байхад сольсон ч одоогийнх өөрчлөгдөхгүй)
  match_type: { args: { value: oneOf(['casual', 'ranked']) }, label: 'Тоглолтын төрөл' },
  aim_stop: { args: { map: oneOf(MAPS) }, label: 'Competitive руу буцах' },
  workshop_map: { args: { map: oneOf(WS_COMP_MAPS) }, label: 'Workshop map' }
};
function validateCommand(type, args = {}) {
  const def = COMMANDS[type]; if (!def) throw new Error('Зөвшөөрөгдөөгүй команд');
  const out = {};
  for (const [k, fn] of Object.entries(def.args)) { const v = fn(args[k]); if (v !== undefined) out[k] = v; }
  return out;
}

/* ---------- Ranked боломжтой эсэх (сервер дээр шийднэ; UI зөвхөн харуулна) ---------- */
const FIRST_TO_10 = 'First to 10 тоглолт BRP-д нөлөөлөхгүй.';
function rankedAvailability(settings, d) {
  d = d || {};
  const agentOk = ranking.verGte(d.agentVersion, ranking.MIN_AGENT) && !!d.agentVersion;
  const guard = d.guard && typeof d.guard === 'object' ? d.guard : null;
  const why = (list) => { const x = list.find(([c]) => c); return x ? x[1] : null; };
  const comp = why([[!settings.installed, 'Чансааны migration (006) хараахан хийгдээгүй'], [!settings.enabled, 'Чансаа одоогоор идэвхгүй (admin)'],
    [!settings.competitive, 'Ranked Competitive идэвхгүй (admin)'], [!agentOk, `BERX Agent ${ranking.MIN_AGENT}+ шаардлагатай`]]);
  const aim = why([[!settings.installed, 'Чансааны migration (006) хараахан хийгдээгүй'], [!settings.enabled, 'Чансаа одоогоор идэвхгүй (admin)'],
    [!settings.aim, 'Ranked AIM идэвхгүй — BERX Guard хамгаалалт баталгаажсаны дараа admin асаана'], [!agentOk, `BERX Agent ${ranking.MIN_AGENT}+ шаардлагатай`],
    [!(guard && guard.ok), 'BERX Guard плагин серверт илрээгүй — Ranked AIM боломжгүй']]);
  return { competitive: { ok: !comp, why: comp }, aim: { ok: !aim, why: aim }, agentOk, guard: guard ? { ok: !!guard.ok, version: guard.version || null } : null,
    matchType: d.matchType === 'ranked' ? 'ranked' : 'casual', settings: { enabled: settings.enabled, competitive: settings.competitive, aim: settings.aim } };
}

/* ---------- Agent-ийн Workshop/AIM төлөвийг шүүх (зөвхөн catalog-т байгаа утга) ---------- */
function cleanArena(a) {
  if (!a || typeof a !== 'object') return null;
  const ids = CATALOG.map(m => m.id);
  let aim = null;
  if (a.aim && AIM_MAPS.includes(a.aim.map)) {
    try { aim = { map: a.aim.map, ...arena.aimSettings(a.aim), since: Number(a.aim.since) || null, winlimit: a.aim.winlimit !== false, ranked: a.aim.ranked === true && +a.aim.rounds !== 10 }; } catch (e) { aim = null; }
  }
  const w = a.workshop && ids.includes(a.workshop.id) && arena.PHASES.includes(a.workshop.phase) ? {
    id: a.workshop.id, workshopId: CATALOG.find(m => m.id === a.workshop.id).workshopId, purpose: a.workshop.purpose === 'map' ? 'map' : 'aim', phase: a.workshop.phase,
    error: a.workshop.error ? String(a.workshop.error).slice(0, 240) : null, warning: a.workshop.warning ? String(a.workshop.warning).slice(0, 240) : null,
    since: Number(a.workshop.since) || null, updatedAt: Number(a.workshop.updatedAt) || null,
    runtimeMap: typeof a.workshop.runtimeMap === 'string' && /^[\w/.-]{1,64}$/.test(a.workshop.runtimeMap) ? a.workshop.runtimeMap : null
  } : null;
  const r = a.result && typeof a.result === 'object' ? a.result : null;
  const names = (x) => (Array.isArray(x) ? x : []).slice(0, 5).map(n => String(n).slice(0, 32));
  const result = r && ['CT', 'T'].includes(r.winner) && Number.isInteger(+r.ct) && Number.isInteger(+r.t) && arena.ROUNDS.includes(+r.rounds)
    ? { winner: r.winner, ct: +r.ct, t: +r.t, rounds: +r.rounds, at: Number(r.at) || null, names: { CT: names(r.names && r.names.CT), T: names(r.names && r.names.T) } } : null;
  const installed = a.installed && typeof a.installed === 'object' ? Object.fromEntries(ids.filter(id => typeof a.installed[id] === 'boolean').map(id => [id, a.installed[id]])) : {};
  const known = Array.isArray(a.catalog) ? ids.filter(id => a.catalog.includes(id)) : [];
  return { mode: aim ? 'aim' : 'competitive', aim, workshop: w, installed, agentCatalog: known, result };
}
const aimOf = (data) => (data && data.arena && data.arena.aim) || null;
const teamCap = (data) => { const aim = aimOf(data); return aim ? { CT: aim.size, T: aim.size, SPEC: TEAM_CAP.SPEC } : TEAM_CAP; };

/* ---------- Agent нэвтрэлт ---------- */
function agentAuthorized(req) {
  const secret = process.env.SERVER_AGENT_SECRET || '';
  if (secret.length < 24) return false; // тохируулаагүй эсвэл хэт богино
  const h = String(req.headers.authorization || '');
  const got = h.startsWith('Bearer ') ? h.slice(7) : '';
  const a = crypto.createHash('sha256').update(got).digest(), b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

/* ---------- Төлөв ---------- */
async function readState() {
  const row = (await db.select('server_state', { eq: { id: 'main' }, limit: 1 }))[0];
  const configured = !!process.env.SERVER_AGENT_SECRET;
  if (!row) return { configured, online: false, lastSeen: null, data: null };
  const fresh = now() - row.updated_at < STALE_MS;
  return { configured, online: fresh && !!(row.data && row.data.online), lastSeen: row.updated_at, data: row.data || {} };
}

async function teamsWithUsers() {
  const [teams, users] = await Promise.all([db.select('server_teams', {}), db.select('users', { columns: 'id,nick,steam_id,avatar,avatar_v' })]);
  const byId = Object.fromEntries(users.map(u => [u.id, u]));
  const out = { CT: [], T: [], SPEC: [] };
  teams.sort((a, b) => a.updated_at - b.updated_at).forEach(t => { const u = byId[t.user_id]; if (u && out[t.team]) out[t.team].push({ userId: u.id, nick: u.nick, steamId: u.steam_id || null }); });
  const version = teams.reduce((m, t) => Math.max(m, t.updated_at || 0), 0);
  return { teams: out, version };
}

async function publicState(me) {
  const [st, tw, votes, cmds, rset, access, sr] = await Promise.all([
    readState(), teamsWithUsers(), db.select('server_votes', {}),
    me.is_admin ? db.select('server_commands', { order: 'created_at.desc', limit: 12 }) : Promise.resolve([]),
    ranking.getSettings(), me.is_admin ? accessSummary().catch(() => null) : Promise.resolve(null), series.read()
  ]);
  const d = st.data || {};
  const tally = {}; MAPS.forEach(m => tally[m] = 0); votes.forEach(v => { if (tally[v.map] !== undefined) tally[v.map]++; });
  const myVote = (votes.find(v => v.user_id === me.id) || {}).map || null;
  let connect = null;
  if (st.online && d.address) {
    const pw = process.env.SERVER_PASSWORD || '';
    // Нууц үг зөвхөн нэвтэрсэн гишүүнд; RCON нууц үг огт энд байхгүй
    connect = { address: d.address, hasPassword: !!pw, command: `connect ${d.address}${pw ? `; password ${pw}` : ''}`, steamUrl: `steam://connect/${d.address}${pw ? '/' + encodeURIComponent(pw) : ''}` };
  }
  // Workshop/AIM төлөв: heartbeat шинэ (25с) бол offline үед ч харуулна (map татаж/ачаалж байхад сервер хариу өгөхгүй байж болно)
  const fresh = st.lastSeen && now() - st.lastSeen < STALE_MS;
  const arenaState = fresh && d.arena ? d.arena : null;
  // AIM: хоёр багт ижил зэвсэг өгдөг ч WeaponPaints тоглогчийн тухайн үеийн багийн (T/CT) skin-ийг хэрэглэдэг →
  // таны loadout-д тэр зэвсгийн skin T ба CT-д байгаа эсэхийг харуулна (зөвхөн өөрийнх)
  let aimSkins = null;
  const aimNow = arenaState && arenaState.aim;
  if (aimNow && me.steam_id && process.env.SKINS_ENABLED === '1') {
    try {
      const row = (await db.select('skin_loadouts', { eq: { steam_id: me.steam_id }, limit: 1 }))[0];
      const d = String(arena.WEAPON_DEF[aimNow.weapon]), lo = (row && row.loadout) || {};
      aimSkins = { weapon: aimNow.weapon, T: !!(lo['2'] && lo['2'].weapons && lo['2'].weapons[d]), CT: !!(lo['3'] && lo['3'].weapons && lo['3'].weapons[d]) };
    } catch (e) { aimSkins = null; }
  }
  return {
    configured: st.configured, online: st.online, lastSeen: st.lastSeen, aimSkins,
    ranked: rankedAvailability(rset, st.online || (st.lastSeen && now() - st.lastSeen < STALE_MS) ? d : {}),
    catalog: { competitive: MAPS, workshop: CATALOG.map(({ id, name, category, workshopId, mapName, author, sizeMB, teamSizes, image, source }) => ({ id, name, category, workshopId, mapName, author, sizeMB, teamSizes, image, source })),
      weapons: arena.WEAPON_LABELS, sizes: arena.SIZES, rounds: arena.ROUNDS },
    arena: arenaState,
    server: st.online ? {
      map: d.map || null, mode: d.mode || null, phase: d.phase || null, score: d.score || null, paused: d.paused === true,
      players: Array.isArray(d.players) ? d.players.slice(0, 40) : [], playerCount: Array.isArray(d.players) ? d.players.filter(p => !p.bot).length : null,
      bots: Array.isArray(d.players) ? d.players.filter(p => p.bot).length : 0, maxPlayers: d.maxPlayers || null, matchzy: !!d.matchzy, hostname: d.hostname || null, settings: d.settings || null,
      mapsAvailable: d.mapsAvailable || null
    } : null,
    connect, teams: tw.teams, teamsVersion: tw.version, appliedTeamsVersion: d.appliedTeamsVersion || null, cap: teamCap(arenaState ? d : null),
    votes: tally, myVote, maps: MAPS, series: series.view(sr, tw.teams, me),
    commands: me.is_admin ? cmds.map(c => ({ id: c.id, type: c.type, label: (COMMANDS[c.type] || {}).label || c.type, args: c.args, status: c.status, ok: c.ok, output: c.output ? String(c.output).slice(0, 200) : null, createdAt: c.created_at })) : undefined,
    access: me.is_admin ? access : undefined,
    serverMode: await modeFor(me),
    commandTypes: me.is_admin ? Object.fromEntries(Object.entries(COMMANDS).map(([k, v]) => [k, v.label])) : undefined
  };
}

/* ---------- Серверийн хандалт: whitelist + FACEIT cheat-ban шүүлтүүр ----------
 *  • Whitelist: зөвхөн сайтад бүртгэлтэй, Steam-ээ холбосон хүн серверт орно (MatchZy cfg/MatchZy/whitelist.cfg —
 *    agent энэ жагсаалтаар файлыг шинэчилж, matchzy_whitelist_enabled_default-ийг асаана; аль хэдийн байгаа
 *    бүртгэлгүй тоглогчийг kick хийнэ).
 *  • FACEIT: FACEIT Data API-аар идэвхтэй CHEAT ban-тай тоглогчийг (whitelist асаалттай эсэхээс үл хамааран) оруулахгүй.
 *    API алдаа / FACEIT данс байхгүй → блоклохгүй (зохиохгүй; зөвхөн батлагдсан идэвхтэй cheat ban).
 *  • Тохиргоо server_state.id='access' мөрөнд (шинэ хүснэгт/migration хэрэггүй). Зөвхөн admin өөрчилнө. */
const ACCESS_ID = 'access';
const FACEIT_TTL = 6 * 3600e3, FACEIT_ERR_TTL = 15 * 60e3;
const FACEIT_BASE = () => process.env.FACEIT_API_BASE || 'https://open.faceit.com/data/v4';   // тестэд хуурамч FACEIT
let fetchImpl = (...a) => fetch(...a);
let accessMemo = null;      // { at, value } — poll 5с тутамд DB-г хэт олон уншихгүй (10с)
async function readAccess() {
  const row = (await db.select('server_state', { eq: { id: ACCESS_ID }, limit: 1 }))[0];
  const d = (row && row.data) || {};
  return { mode: MODES_ACCESS.includes(d.mode) ? d.mode : 'closed', whitelist: d.whitelist === true, faceit: d.faceit === true, cache: d.cache && typeof d.cache === 'object' ? d.cache : {}, updatedAt: d.updatedAt || null, updatedBy: d.updatedBy || null };
}
// Серверийн горим (admin шийднэ): closed = зөвхөн admin · casual = бүх бүртгэлтэй гишүүн · tournament = зөвхөн багийн гишүүд (+spectator, admin)
// Анхдагч = closed: сервер асмагц хэн ч шууд орохгүй, admin нээнэ.
const MODES_ACCESS = ['closed', 'casual', 'tournament'];
async function writeAccess(a) {
  accessMemo = null;
  await db.upsert('server_state', { id: ACCESS_ID, data: { mode: MODES_ACCESS.includes(a.mode) ? a.mode : 'closed', whitelist: !!a.whitelist, faceit: !!a.faceit, cache: a.cache || {}, updatedAt: a.updatedAt || null, updatedBy: a.updatedBy || null }, updated_at: now() }, ['id']);
}
// FACEIT ban-ы жагсаалтаас идэвхтэй CHEAT ban-ыг ялгана (бусад ban — toxicity, leaver — серверээс хасахгүй)
const CHEAT_RE = /cheat|hack|anti[\s_-]*cheat|\bac\b|aimbot|wallhack|scripting|exploit/i;
function activeCheatBan(items, at = now()) {
  for (const b of Array.isArray(items) ? items : []) {
    if (!b || typeof b !== 'object') continue;
    const text = [b.type, b.reason, b.ban_type, b.name].filter(x => typeof x === 'string').join(' ');
    if (!CHEAT_RE.test(text)) continue;
    const ends = b.ends_at ? Date.parse(b.ends_at) : NaN, starts = b.starts_at ? Date.parse(b.starts_at) : NaN;
    if (Number.isFinite(starts) && starts > at) continue;
    if (!b.ends_at || !Number.isFinite(ends) || ends > at) return { banned: true, reason: String(b.reason || b.type || 'cheating').slice(0, 80) };
  }
  return { banned: false, reason: null };
}
async function faceitBanCheck(steamId) {
  const key = process.env.FACEIT_API_KEY || '';
  if (!key) return { error: 'FACEIT_API_KEY тохируулаагүй' };
  const H = { Authorization: `Bearer ${key}` };
  const get = async (url) => { const r = await fetchImpl(url, { headers: H, signal: AbortSignal.timeout(3500) }); if (r.status === 404) return null; if (!r.ok) throw new Error('FACEIT HTTP ' + r.status); return r.json(); };
  try {
    let pl = await get(`${FACEIT_BASE()}/players?game=cs2&game_player_id=${steamId}`);
    if (!pl || !pl.player_id) pl = await get(`${FACEIT_BASE()}/players?game=csgo&game_player_id=${steamId}`);
    if (!pl || !pl.player_id) return { account: false, banned: false };
    const bans = await get(`${FACEIT_BASE()}/players/${encodeURIComponent(pl.player_id)}/bans?offset=0&limit=50`);
    const r = activeCheatBan(bans && bans.items);
    return { account: true, nick: String(pl.nickname || '').slice(0, 32), banned: r.banned, reason: r.reason };
  } catch (e) { return { error: String(e.message || e).slice(0, 80) }; }
}
// Agent-д өгөх жагсаалт. FACEIT асаалттай бол хамгийн хуучирсан нэг тоглогчийн мэдээллийг poll бүрт шинэчилнэ.
async function agentAccess() {
  if (accessMemo && now() - accessMemo.at < 10e3) return accessMemo.value;
  const [a, users] = await Promise.all([readAccess(), db.select('users', { columns: 'id,nick,steam_id,is_admin' })]);
  const linked = users.filter(u => isSteam(u.steam_id));
  if (a.faceit && process.env.FACEIT_API_KEY) {
    const stale = linked.map(u => ({ u, c: a.cache[u.steam_id] }))
      .filter(x => !x.c || now() - (x.c.t || 0) > (x.c.error ? FACEIT_ERR_TTL : FACEIT_TTL))
      .sort((x, y) => ((x.c && x.c.t) || 0) - ((y.c && y.c.t) || 0)).slice(0, 3);     // poll бүрт ≤3 (зэрэг), FACEIT rate limit-д ээлтэй
    if (stale.length) {
      const res = await Promise.all(stale.map(x => faceitBanCheck(x.u.steam_id)));
      stale.forEach((x, i) => { const r = res[i], sid = x.u.steam_id;
        a.cache[sid] = { t: now(), ...(r.error ? { error: r.error, banned: !!(a.cache[sid] || {}).banned } : { account: !!r.account, banned: !!r.banned, reason: r.reason || null, nick: r.nick || null }) }; });
      for (const k of Object.keys(a.cache)) if (!linked.some(u => u.steam_id === k)) delete a.cache[k];   // бүртгэлээс хасагдсан
      await writeAccess(a);
    }
  }
  const blocked = a.faceit ? linked.filter(u => a.cache[u.steam_id] && a.cache[u.steam_id].banned).map(u => u.steam_id).sort() : [];
  const allowed = await allowedSteamIds(a.mode, linked);
  const steamIds = [...new Set(allowed)].filter(s => !blocked.includes(s)).sort();
  const whitelist = steamIds.length > 0;      // горим бүрт whitelist асаалттай (хоосон жагсаалтаар хэнийг ч оруулахгүй болгохгүй — admin Steam холбоогүй бол)
  const version = crypto.createHash('sha256').update(JSON.stringify({ whitelist, mode: a.mode, faceit: a.faceit, steamIds, blocked })).digest('hex').slice(0, 16);
  const value = { whitelist, mode: a.mode, faceit: a.faceit, steamIds, blocked, version };
  accessMemo = { at: now(), value };
  return value;
}
// Хэрэглэгч бүрт: одоогийн горим, тэр серверт орж чадах эсэх (UI-ийн «Серверт холбогдох»)
async function modeFor(me) {
  try {
    const a = await readAccess();
    if (me.is_admin) return { mode: a.mode, canJoin: true };
    if (!isSteam(me.steam_id)) return { mode: a.mode, canJoin: false, why: 'Steam холбоогүй' };
    const users = await db.select('users', { columns: 'id,steam_id,is_admin' });
    const ok = (await allowedSteamIds(a.mode, users.filter(u => isSteam(u.steam_id)))).includes(me.steam_id);
    let why = null;
    if (!ok) {
      if (a.mode === 'closed') why = 'Сервер хаалттай';
      else { const sr = await series.read().catch(() => null); why = sr && ['ready', 'live'].includes(sr.status) ? 'Зөвхөн тэмцээний багийн гишүүд' : 'Map veto дууссаны дараа нээгдэнэ'; }
    }
    return { mode: a.mode, canJoin: ok, why };
  } catch (e) { return null; }
}
// Горимын дагуу серверт орж болох SteamID64 (admin үргэлж)
async function allowedSteamIds(mode, linked) {
  const admins = linked.filter(u => u.is_admin).map(u => u.steam_id);
  if (mode === 'casual') return linked.map(u => u.steam_id);
  if (mode !== 'tournament') return admins;
  // Тэмцээн: баг хуваагдаж, map veto ДУУССАНЫ дараа (ready/live) л багийн гишүүд орно. Түүнээс өмнө зөвхөн admin.
  const sr = await series.read().catch(() => null);
  if (!sr || !sr.roster || !['ready', 'live'].includes(sr.status)) return admins;
  const tw = await teamsWithUsers();
  return [...admins, ...sr.roster.team1, ...sr.roster.team2].map(p => (typeof p === 'string' ? p : p.steamId)).concat(tw.teams.SPEC.map(p => p.steamId)).filter(isSteam);
}
async function accessSummary() {
  const [a, users] = await Promise.all([readAccess(), db.select('users', { columns: 'id,nick,steam_id,is_admin' })]);
  const linked = users.filter(u => isSteam(u.steam_id));
  const c = (u) => a.cache[u.steam_id];
  return {
    mode: a.mode, allowed: (await allowedSteamIds(a.mode, linked)).length, adminsLinked: linked.filter(u => u.is_admin).length,
    whitelist: a.whitelist, faceit: a.faceit, faceitKey: !!process.env.FACEIT_API_KEY, registered: linked.length, unlinked: users.length - linked.length,
    checked: linked.filter(u => c(u) && !c(u).error).length, noFaceit: linked.filter(u => c(u) && c(u).account === false).length,
    blocked: linked.filter(u => c(u) && c(u).banned).map(u => ({ nick: u.nick, steamId: u.steam_id, reason: c(u).reason || 'cheating' })),
    updatedAt: a.updatedAt
  };
}

/* ---------- Хэрэглэгчийн үйлдлүүд (/api/action) ---------- */
const inPlayingTeam = async (userId) => (await db.select('server_teams', { eq: { user_id: userId }, limit: 1 })).some(r => r.team === 'CT' || r.team === 'T');
const ACTIONS = {
  ...series.makeActions({ teamsWithUsers, enqueue: (me, type, args) => db.insert('server_commands', { id: uid(), type, args, status: 'pending', created_by: me.id, created_at: now() }) }),
  async 'server.vote'(me, p) {
    if (!MAPS.includes(p.map)) throw new Error('Map буруу');
    await db.upsert('server_votes', { user_id: me.id, map: p.map, updated_at: now() }, ['user_id']);
  },
  async 'server.join'(me, p) {
    const team = p.team;
    if (!TEAM_CAP[team]) throw new Error('Баг буруу');
    if (team !== 'SPEC' || await inPlayingTeam(me.id)) await series.assertTeamsOpen(me);
    if (team !== 'SPEC' && !me.steam_id) throw new Error('Багт нэгдэхийн тулд Steam ID-гаа холбоно уу (Тохиргоо → Профайл)');
    const cap = teamCap((await readState()).data);
    const rows = await db.select('server_teams', { eq: { team } });
    if (rows.filter(r => r.user_id !== me.id).length >= cap[team]) throw new Error(`${team === 'CT' ? 'Counter-Terrorists' : team === 'T' ? 'Terrorists' : 'Spectator'} баг дүүрсэн байна`);
    await db.upsert('server_teams', { user_id: me.id, team, updated_at: now() }, ['user_id']);
  },
  async 'server.leave'(me) { if (await inPlayingTeam(me.id)) await series.assertTeamsOpen(me); await db.remove('server_teams', { user_id: me.id }); },
  async 'server.move'(me, p) {
    if (!me.is_admin) throw new Error('Admin эрх хэрэгтэй');
    await series.assertTeamsOpen(me);
    if (p.team === 'NONE') return db.remove('server_teams', { user_id: p.userId });
    if (!TEAM_CAP[p.team]) throw new Error('Баг буруу');
    const u = (await db.select('users', { eq: { id: p.userId }, limit: 1, columns: 'id,steam_id' }))[0]; if (!u) throw new Error('Хэрэглэгч олдсонгүй');
    const cap = teamCap((await readState()).data);
    const rows = await db.select('server_teams', { eq: { team: p.team } });
    if (rows.filter(r => r.user_id !== u.id).length >= cap[p.team]) throw new Error('Баг дүүрсэн');
    await db.upsert('server_teams', { user_id: u.id, team: p.team, updated_at: now() }, ['user_id']);
  },
  async 'server.access'(me, p) {
    if (!me.is_admin) throw new Error('Admin эрх хэрэгтэй');
    const a = await readAccess();
    if (p.whitelist !== undefined) a.whitelist = bool(p.whitelist);
    if (p.mode !== undefined) { if (!MODES_ACCESS.includes(p.mode)) throw new Error('Горим буруу'); a.mode = p.mode; }
    if (p.faceit !== undefined) {
      a.faceit = bool(p.faceit);
      if (a.faceit && !process.env.FACEIT_API_KEY) throw new Error('FACEIT_API_KEY тохируулаагүй (Vercel → Environment Variables)');
    }
    const wasClosed = (await readAccess()).mode === 'closed';
    a.updatedAt = now(); a.updatedBy = me.id;
    await writeAccess(a);
    // Хаалттай → энгийн тоглолтоор нээсэн: бүх гишүүнд утсаар (тэмцээний үед зөвхөн багийнхан — series_load дээр)
    if (wasClosed && a.mode === 'casual') await require('./push').events.serverOpened(a.mode, me.id);
  },
  async 'server.cmd'(me, p) {
    if (!me.is_admin) throw new Error('Admin эрх хэрэгтэй'); // frontend-ээс гадна BACKEND дээр шалгана
    const args = validateCommand(p.type, p.args || {});
    const st = await readState();
    if (AIM_BLOCKED.includes(p.type) && aimOf(st.data)) throw new Error('AIM горимд энэ команд боломжгүй — эхлээд Competitive руу буцна уу');
    if (p.type === 'aim_rematch' && !aimOf(st.data)) throw new Error('AIM горим идэвхгүй байна');
    let loadSr = null;
    if (p.type === 'series_load') {
      const sr = loadSr = await series.read(); if (sr.id !== args.id || sr.status !== 'ready') throw new Error('Цуврал бэлэн биш (veto дуусаагүй эсвэл цуцлагдсан)');
      const a = await readAccess(); if (a.mode !== 'tournament') { a.mode = 'tournament'; a.updatedAt = now(); a.updatedBy = me.id; await writeAccess(a); }   // зөвхөн багийн гишүүд
    }
    // Ranked: сервер дээр дахин шалгана (UI-ийн disabled товчинд итгэхгүй)
    const cur = aimOf(st.data);
    const wantRanked = p.type === 'match_type' ? args.value === 'ranked'
      : p.type === 'aim_start' ? args.ranked === true
      : p.type === 'aim_rematch' ? (args.ranked !== undefined ? args.ranked : !!(cur && cur.ranked)) : false;
    if (wantRanked) {
      const av = rankedAvailability(await ranking.getSettings(), st.data);
      const isAim = p.type !== 'match_type';
      const rounds = isAim ? (args.rounds !== undefined ? args.rounds : cur && cur.rounds) : null;
      if (isAim && +rounds === 10) { if (args.ranked === true) throw new Error(FIRST_TO_10); args.ranked = false; }
      else if (!(isAim ? av.aim : av.competitive).ok) throw new Error((isAim ? av.aim : av.competitive).why);
      else if (p.type === 'aim_rematch') args.ranked = true;   // хадгалсан төрлийг тодорхой баталгаажуулж agent руу
    }
    const pending = await db.select('server_commands', { eq: { status: 'pending' } });
    if (pending.length >= 20) throw new Error('Хэт олон хүлээгдэж буй команд байна — сервер холбогдсон эсэхийг шалгана уу');
    await db.insert('server_commands', { id: uid(), type: p.type, args, status: 'pending', created_by: me.id, created_at: now() });
    if (loadSr && loadSr.roster) await require('./push').events.seriesReady(loadSr.roster);
  }
};

/* ---------- /api/server/* ---------- */
async function handle(req, res, p, ctx) {
  const { send, readBody, me, ping } = ctx;
  // --- Agent endpoints (Bearer SERVER_AGENT_SECRET) ---
  if (p.startsWith('/server/agent/')) {
    if (!agentAuthorized(req)) return send(res, 401, { error: 'agent unauthorized' });
    if (p === '/server/agent/heartbeat' && req.method === 'POST') {
      const b = await readBody(req);
      const clean = {
        online: b.online !== false, map: typeof b.map === 'string' ? b.map.slice(0, 40) : null, mode: b.mode ? String(b.mode).slice(0, 20) : null,
        phase: ['warmup', 'live', 'finished', 'practice', 'unknown'].includes(b.phase) ? b.phase : 'unknown', paused: b.paused === true,
        score: b.score && typeof b.score === 'object' ? { ct: Number(b.score.ct) || 0, t: Number(b.score.t) || 0 } : null,
        players: (Array.isArray(b.players) ? b.players : []).slice(0, 40).map(x => ({ name: String(x.name || '').slice(0, 32), steamId: isSteam(x.steamId) ? String(x.steamId) : null, team: ['CT', 'T', 'SPEC'].includes(x.team) ? x.team : null, bot: !!x.bot, ping: Number.isFinite(+x.ping) ? Math.round(+x.ping) : null, userid: Number.isFinite(+x.userid) ? +x.userid : null })),
        maxPlayers: Number(b.maxPlayers) || null, address: typeof b.address === 'string' && /^[\w.\-]+:\d{2,5}$/.test(b.address) ? b.address : null,
        hostname: b.hostname ? String(b.hostname).slice(0, 64) : null, matchzy: !!b.matchzy, appliedTeamsVersion: Number(b.appliedTeamsVersion) || null,
        settings: b.settings && typeof b.settings === 'object' ? Object.fromEntries(Object.entries(b.settings).slice(0, 20).map(([k, v]) => [String(k).slice(0, 40), String(v).slice(0, 20)])) : null,
        agentVersion: b.agentVersion ? String(b.agentVersion).slice(0, 12) : null,
        // Серверт суусан эсэх (agent шалгана): true = бий, false = алга, байхгүй = тодорхойгүй (хуучин agent)
        skins: b.skins && typeof b.skins === 'object' ? { enabled: !!b.skins.enabled, db: String(b.skins.db || '').slice(0, 12), schema: String(b.skins.schema || '').slice(0, 12),
          lastSync: Number(b.skins.lastSync) || null, pending: Number.isFinite(+b.skins.pending) ? +b.skins.pending : null, error: b.skins.error ? String(b.skins.error).slice(0, 200) : null } : null,
        mapsAvailable: b.mapsAvailable && typeof b.mapsAvailable === 'object'
          ? Object.fromEntries(MAPS.filter(m => typeof b.mapsAvailable[m] === 'boolean').map(m => [m, b.mapsAvailable[m]])) : null,
        arena: cleanArena(b.arena),
        // Phase 3: Competitive-ийн сонгосон төрөл, BERX Guard (CSS плагин)-ийн төлөв — agent 1.5.0+
        matchType: b.matchType === 'ranked' ? 'ranked' : 'casual',
        guard: b.guard && typeof b.guard === 'object' ? { ok: b.guard.ok === true, version: b.guard.version ? String(b.guard.version).slice(0, 16) : null, checkedAt: Number(b.guard.checkedAt) || null,
          error: b.guard.error ? String(b.guard.error).slice(0, 160) : null } : null
      };
      // BERX TOURNAMENT: agent-ийн цувралын явц (map бүрийн дүн) → сайтын цуврал
      if (b.series) { try { await series.syncFromAgent(b.series); } catch (e) { /* цувралын алдаа heartbeat-ийг зогсоохгүй */ } }
      const prev = (await db.select('server_state', { eq: { id: 'main' }, limit: 1 }))[0];
      await db.upsert('server_state', { id: 'main', data: clean, updated_at: now() }, ['id']);
      // Төлөв мэдэгдэхүйц өөрчлөгдсөн үед л сайт руу realtime ping (хэт олон ping-ээс сэргийлнэ)
      const pd = (prev && prev.data) || {};
      const changed = !prev || now() - prev.updated_at > STALE_MS || pd.map !== clean.map || pd.phase !== clean.phase || JSON.stringify(pd.score) !== JSON.stringify(clean.score) || (pd.players || []).length !== clean.players.length || JSON.stringify(pd.arena) !== JSON.stringify(clean.arena);
      if (changed) await ping({ server: true });
      return send(res, 200, { ok: true });
    }
    if (p === '/server/agent/poll') {
      const pending = (await db.select('server_commands', { eq: { status: 'pending' }, order: 'created_at.asc', limit: 10 }));
      for (const c of pending) await db.update('server_commands', { id: c.id }, { status: 'sent', sent_at: now() });
      const tw = await teamsWithUsers();
      let access = null; try { access = await agentAccess(); } catch (e) { access = null; }   // алдаа → agent одоогийн төлвөө хадгална
      const sr = await series.read().catch(() => null);
      return send(res, 200, { commands: pending.map(c => ({ id: c.id, type: c.type, args: c.args || {} })), teams: tw.teams, teamsVersion: tw.version, access, series: sr ? series.agentView(sr) : null });
    }
    if (p === '/server/agent/result' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.id) return send(res, 400, { error: 'id' });
      await db.update('server_commands', { id: String(b.id) }, { status: b.ok ? 'done' : 'failed', ok: !!b.ok, output: String(b.output || '').slice(0, 2000), done_at: now() });
      await ping({ server: true });
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'Not found' });
  }
  // --- Хэрэглэгчийн endpoint ---
  if (!me) return send(res, 401, { error: 'Нэвтрээгүй' });
  if (p === '/server/state') return send(res, 200, await publicState(me));
  return send(res, 404, { error: 'Not found' });
}

module.exports = { agentAccess, accessSummary, activeCheatBan, faceitBanCheck, _setFetch: (f) => { fetchImpl = f; accessMemo = null; }, _resetAccessMemo: () => { accessMemo = null; }, rankedAvailability, FIRST_TO_10, handle, ACTIONS, COMMANDS, MAPS, CATALOG, validateCommand, agentAuthorized, cleanArena };
