/* =========================================================
 * BERX TOURNAMENT — цуврал тоглолт (BO1 / BO3 / BO5): баг, ахлагч, map veto
 * ---------------------------------------------------------
 *  • Баг = server_teams (CT мөр → Баг 1, T мөр → Баг 2). Слотын дараалал = нэгдсэн цаг.
 *    1-р слотын хүн = АХЛАГЧ. Багийн нэр анхдагчаар "Team <ахлагчийн нэр>", admin сольж болно.
 *  • Veto: map pool 7. Баг 1 эхэлнэ.
 *      BO1: ban ban ban ban ban ban → үлдсэн 1 map
 *      BO3: pick pick, ban ban ban ban → үлдсэн 1 = decider
 *      BO5: pick pick, ban(1) pick(2) ban(2) pick(1) → үлдсэн 1 = decider
 *  • Тал: 1-р map knife; decider knife; дундах map бүрт баг өмнөх map-ын ЭХЛЭСЭН талаа солино (swap).
 *  • Төлөв: setup → veto → ready → live → finished (эсвэл admin цуцална). server_state.id='series' (migration хэрэггүй).
 *  • Бүх шалгалт серверт: зөвхөн тухайн ээлжийн багийн ахлагч (эсвэл admin) veto хийнэ; UI-д итгэхгүй.
 * ========================================================= */
'use strict';
const crypto = require('crypto');
const db = require('./db');

const SERIES_ID = 'series';
const POOL = ['mirage', 'inferno', 'nuke', 'ancient', 'anubis', 'dust2', 'cache'];
const FORMATS = { bo1: 1, bo3: 3, bo5: 5 };
const SEQ = {
  bo1: ['b1', 'b2', 'b1', 'b2', 'b1', 'b2'],
  bo3: ['p1', 'p2', 'b1', 'b2', 'b1', 'b2'],
  bo5: ['p1', 'p2', 'b1', 'p2', 'b2', 'p1']
};
const TEAM_ROW = { team1: 'CT', team2: 'T' };          // server_teams-ийн утга
const STATUSES = ['setup', 'veto', 'ready', 'live', 'finished'];
const LOCKED = ['veto', 'ready', 'live'];             // эдгээр үед баг өөрчлөх боломжгүй
const now = () => Date.now();

function fresh(format = 'bo3', by = null) {
  return { id: crypto.randomUUID(), status: 'setup', format: FORMATS[format] ? format : 'bo3', pool: POOL.slice(), names: { team1: null, team2: null },
    veto: [], maps: [], roster: null, results: [], winner: null, createdAt: now(), createdBy: by, updatedAt: now() };
}
function normalize(s) {
  if (!s || typeof s !== 'object' || !STATUSES.includes(s.status)) return fresh();
  return { ...fresh(s.format), ...s, names: { team1: null, team2: null, ...(s.names || {}) }, veto: Array.isArray(s.veto) ? s.veto : [], maps: Array.isArray(s.maps) ? s.maps : [], results: Array.isArray(s.results) ? s.results : [] };
}
async function read() {
  const row = (await db.select('server_state', { eq: { id: SERIES_ID }, limit: 1 }))[0];
  return normalize(row && row.data);
}
async function write(s) {
  s.updatedAt = now();
  await db.upsert('server_state', { id: SERIES_ID, data: s, updated_at: s.updatedAt }, ['id']);
  return s;
}

/* ---------- цэвэр логик (unit тест) ---------- */
const teamOf = (code) => (code[1] === '1' ? 'team1' : 'team2');
const actOf = (code) => (code[0] === 'p' ? 'pick' : 'ban');
function remaining(s) { const used = new Set(s.veto.map(v => v.map)); return s.pool.filter(m => !used.has(m)); }
function nextStep(s) {
  if (s.status !== 'veto') return null;
  const seq = SEQ[s.format], i = s.veto.length;
  if (i >= seq.length) return null;
  return { i, team: teamOf(seq[i]), act: actOf(seq[i]) };
}
// Veto дууссаны дараах map-ын дараалал: pick-үүд (дарааллаар) + үлдсэн decider. Тал: эхний ба decider = knife, бусад = swap.
function buildMaps(format, veto, pool) {
  const picks = veto.filter(v => v.act === 'pick').map(v => ({ map: v.map, by: v.team }));
  const used = new Set(veto.map(v => v.map));
  const left = pool.filter(m => !used.has(m));
  const list = [...picks, ...(left.length ? [{ map: left[0], by: 'decider' }] : [])].slice(0, FORMATS[format]);
  return list.map((m, i) => ({ ...m, side: i === 0 || (i === list.length - 1 && list.length > 1) ? 'knife' : 'swap' }));
}
function applyVeto(s, team, map) {
  const st = nextStep(s);
  if (!st) throw new Error('Veto идэвхгүй байна');
  if (st.team !== team) throw new Error('Одоо таны багийн ээлж биш');
  if (!remaining(s).includes(map)) throw new Error('Энэ map сонгох боломжгүй (аль хэдийн сонгогдсон/хасагдсан)');
  const veto = [...s.veto, { team, act: st.act, map, at: now() }];
  const out = { ...s, veto };
  if (veto.length === SEQ[s.format].length) { out.maps = buildMaps(s.format, veto, s.pool); out.status = 'ready'; }
  return out;
}
const cleanName = (v) => { const n = String(v || '').replace(/[^\p{L}\p{N} _.\-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24); return n.length >= 2 ? n : null; };
// Баг: { team1: [{userId,nick,steamId}...], team2: [...] } (слотын дарааллаар)
function teamsFrom(teams) { return { team1: (teams && teams.CT) || [], team2: (teams && teams.T) || [] }; }
function displayNames(s, teams) {
  const t = s.roster || teamsFrom(teams);
  const auto = (k, i) => (t[k] && t[k][0] ? 'Team ' + t[k][0].nick : 'Баг ' + i);
  return { team1: s.names.team1 || auto('team1', 1), team2: s.names.team2 || auto('team2', 2) };
}
// Сайтад харуулах төлөв (тухайн хэрэглэгчээс хамаарсан canVeto)
function view(s, teams, me) {
  const t = s.roster || teamsFrom(teams), names = displayNames(s, teams), st = nextStep(s);
  const captain = { team1: t.team1[0] ? t.team1[0].userId : null, team2: t.team2[0] ? t.team2[0].userId : null };
  const myTeam = me ? (t.team1.some(p => p.userId === me.id) ? 'team1' : t.team2.some(p => p.userId === me.id) ? 'team2' : null) : null;
  return {
    id: s.id, status: s.status, format: s.format, bestOf: FORMATS[s.format], pool: s.pool, names, customNames: s.names, captain, myTeam,
    veto: s.veto, remaining: remaining(s), maps: s.maps, results: s.results, winner: s.winner, locked: LOCKED.includes(s.status),
    turn: st ? { ...st, captain: captain[st.team], mine: !!me && (captain[st.team] === me.id || !!me.is_admin), name: names[st.team] } : null,
    sequence: SEQ[s.format].map(c => ({ team: teamOf(c), act: actOf(c) })), updatedAt: s.updatedAt
  };
}

/* ---------- үйлдлүүд (/api/action) ---------- */
const needAdmin = (me) => { if (!me.is_admin) throw new Error('Admin эрх хэрэгтэй'); };
function makeActions({ teamsWithUsers }) {
  return {
    // Шинэ цуврал / формат солих (veto эхлээгүй үед)
    async 'series.setup'(me, p) {
      needAdmin(me);
      const s = await read();
      if (LOCKED.includes(s.status)) throw new Error('Цуврал явагдаж байна — эхлээд «Цуцлах»');
      const format = FORMATS[p.format] ? p.format : s.format;
      const n = s.status === 'setup' ? { ...s, format, veto: [], maps: [] } : { ...fresh(format, me.id), names: s.names };
      await write(n);
    },
    async 'series.name'(me, p) {
      needAdmin(me);
      if (!['team1', 'team2'].includes(p.team)) throw new Error('Баг буруу');
      const s = await read();
      if (s.status === 'live') throw new Error('Тоглолт явагдаж байхад нэр солих боломжгүй');
      s.names[p.team] = p.name === null || p.name === '' ? null : cleanName(p.name);
      if (p.name && !s.names[p.team]) throw new Error('Нэр 2–24 тэмдэгт (үсэг, тоо, зай, _ . -)');
      await write(s);
    },
    // Veto эхлүүлэх: багийн бүрэлдэхүүнийг түгжинэ (ахлагч = 1-р слот)
    async 'series.veto_start'(me) {
      needAdmin(me);
      const s = await read();
      if (s.status !== 'setup') throw new Error('Veto аль хэдийн эхэлсэн');
      const { teams } = await teamsWithUsers();
      const t = teamsFrom(teams);
      if (!t.team1.length || !t.team2.length) throw new Error('Хоёр багт хамгийн багадаа 1 хүн байх ёстой');
      const noSteam = [...t.team1, ...t.team2].filter(x => !x.steamId);
      if (noSteam.length) throw new Error('Steam холбоогүй тоглогч: ' + noSteam.map(x => x.nick).join(', '));
      await write({ ...s, status: 'veto', veto: [], maps: [], roster: { team1: t.team1, team2: t.team2 } });
    },
    async 'series.veto'(me, p) {
      const s = await read();
      const st = nextStep(s); if (!st) throw new Error('Veto идэвхгүй байна');
      const cap = s.roster[st.team][0];
      if (!me.is_admin && (!cap || cap.userId !== me.id)) throw new Error(`Одоо ${displayNames(s)[st.team]}-ийн ахлагч (${cap ? cap.nick : '—'}) сонгоно`);
      await write(applyVeto(s, st.team, String(p.map || '')));
    },
    async 'series.veto_undo'(me) {
      needAdmin(me);
      const s = await read();
      if (!['veto', 'ready'].includes(s.status) || !s.veto.length) throw new Error('Буцаах veto алга');
      await write({ ...s, status: 'veto', veto: s.veto.slice(0, -1), maps: [] });
    },
    async 'series.cancel'(me) {
      needAdmin(me);
      const s = await read();
      await write({ ...fresh(s.format, me.id), names: s.names });
    }
  };
}
// Баг өөрчлөх (join/leave/move) түгжээ
async function assertTeamsOpen(me) {
  const s = await read();
  if (LOCKED.includes(s.status)) throw new Error(s.status === 'live' ? 'Тоглолт явагдаж байна — баг өөрчлөх боломжгүй' : 'Veto эхэлсэн тул баг түгжигдсэн (admin «Цуцлах» дарж нээнэ)');
}

module.exports = { POOL, FORMATS, SEQ, TEAM_ROW, LOCKED, fresh, normalize, read, write, nextStep, remaining, buildMaps, applyVeto, cleanName, displayNames, view, makeActions, assertTeamsOpen, teamsFrom };
