/* =========================================================
 * BRP статистик — BERX ARENA серверийн тоглолтын (berx_match_players) БОДИТ өгөгдлөөс
 *  GET /api/berx/ranking/stats?user=<id>&type=all|ranked|casual&range=all|30|7&mode=all|competitive|aim1v1|aim2v2&map=all|<map>
 *  • Зөвхөн бүртгэгддэг хэмжүүр: Win rate, ADR, K/D, K/R, HS%, Assist/round, MVP/тоглолт + нийлбэрүүд.
 *    Clutch, entry, flash, utility зэрэг серверт бүртгэгддэггүй хэмжүүрийг ЗОХИОХГҮЙ.
 *  • Δ (сум): сүүлийн 10 тоглолт ↔ түүнээс өмнөх тоглолтууд (өмнөх нь 3-аас цөөн бол Δ = null).
 *  • Баар: багийн бусад гишүүдтэй (≥3 тоглолт, ижил шүүлтүүр) харьцуулсан байр (percentile) + 33/67%-ийн хил.
 * ========================================================= */
'use strict';
const db = require('./db');
const STEAM = /^7656119\d{10}$/;
const DAY = 864e5;
const TYPES = ['all', 'ranked', 'casual'], RANGES = ['all', '30', '7'], MODES = ['all', 'competitive', 'aim1v1', 'aim2v2'];
const METRICS = ['winRate', 'adr', 'kd', 'kpr', 'hs', 'apr', 'mvp'];
const r2 = (x) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

function cleanQuery(q = {}) {
  const pick = (v, list, d) => (list.includes(String(v)) ? String(v) : d);
  const map = /^[a-z0-9_]{1,64}$/.test(String(q.map || '')) ? String(q.map) : 'all';
  return { type: pick(q.type, TYPES, 'all'), range: pick(q.range, RANGES, 'all'), mode: pick(q.mode, MODES, 'competitive'), map };
}

// rows: [{ kills, deaths, assists, headshot_kills, team_kills, damage, mvp, rounds_played, result, has_damage }]
function aggregate(rows) {
  const n = rows.length;
  const s = { matches: n, wins: 0, losses: 0, kills: 0, deaths: 0, assists: 0, hs: 0, rounds: 0, dmg: 0, dmgRounds: 0, mvp: 0, mvpMatches: 0 };
  for (const r of rows) {
    if (r.result === 'win') s.wins++; else if (r.result === 'loss') s.losses++;
    const k = Math.max(0, (r.kills || 0) - (r.team_kills || 0));
    s.kills += k; s.deaths += r.deaths || 0; s.assists += r.assists || 0; s.hs += Math.min(r.headshot_kills || 0, r.kills || 0); s.rounds += r.rounds_played || 0;
    if (r.has_damage && r.damage !== null && r.damage !== undefined) { s.dmg += r.damage; s.dmgRounds += r.rounds_played || 0; }
    if (r.mvp !== null && r.mvp !== undefined) { s.mvp += r.mvp; s.mvpMatches++; }
  }
  const decided = s.wins + s.losses;
  return {
    metrics: {
      winRate: decided ? r2(s.wins / decided * 100) : null,
      adr: s.dmgRounds ? r2(s.dmg / s.dmgRounds) : null,
      kd: n ? r2(s.kills / Math.max(1, s.deaths)) : null,
      kpr: s.rounds ? r2(s.kills / s.rounds) : null,
      hs: s.kills ? r2(s.hs / s.kills * 100) : null,
      apr: s.rounds ? r2(s.assists / s.rounds) : null,
      mvp: s.mvpMatches ? r2(s.mvp / s.mvpMatches) : null
    },
    totals: { matches: n, wins: s.wins, losses: s.losses, kills: s.kills, deaths: s.deaths, assists: s.assists, headshots: s.hs, mvps: s.mvpMatches ? s.mvp : null, rounds: s.rounds }
  };
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)))] : null);
function placement(value, values) {
  if (value === null || values.length < 2) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const below = sorted.filter(v => v < value).length, equal = sorted.filter(v => v === value).length;
  return { p: r2((below + equal / 2) / sorted.length), lo: pct(sorted, 1 / 3), hi: pct(sorted, 2 / 3), min: sorted[0], max: sorted[sorted.length - 1], n: sorted.length };
}

async function load(q, now) {
  const filt = { eq: { status: 'completed' } };
  if (q.mode !== 'all') filt.eq.mode = q.mode;
  if (q.range !== 'all') filt.gte = { started_at: now - Number(q.range) * DAY };
  const [users, rows] = await Promise.all([
    db.select('users', { columns: 'id,nick,steam_id' }),
    db.select('berx_match_players', { ...filt, columns: 'match_id,steam_id,team,kills,deaths,assists,headshot_kills,team_kills,damage,mvp,rounds_played,result,mode,started_at', order: 'started_at.desc', limit: 8000 })
  ]);
  const ids = [...new Set(rows.map(r => r.match_id))];
  const ms = [];
  for (let i = 0; i < ids.length; i += 150) ms.push(...await db.select('berx_matches', { in: { id: ids.slice(i, i + 150) }, columns: 'id,match_type,map,has_damage' }));
  const byM = Object.fromEntries(ms.map(m => [m.id, m]));
  const keep = rows.filter(r => { const m = byM[r.match_id]; if (!m) return false; if (q.type !== 'all' && m.match_type !== q.type) return false; if (q.map !== 'all' && m.map !== q.map) return false; return true; })
    .map(r => ({ ...r, has_damage: !!byM[r.match_id].has_damage, map: byM[r.match_id].map }));
  const maps = [...new Set(rows.map(r => byM[r.match_id] && byM[r.match_id].map).filter(Boolean))].sort();
  return { users, rows: keep, maps };
}

async function statsFor(userId, query = {}, now = Date.now()) {
  const q = cleanQuery(query);
  const { users, rows, maps } = await load(q, now);
  const u = users.find(x => x.id === userId);
  if (!u) return null;
  const mine = STEAM.test(String(u.steam_id || '')) ? rows.filter(r => r.steam_id === u.steam_id).sort((a, b) => b.started_at - a.started_at) : [];
  const all = aggregate(mine);
  const recent = aggregate(mine.slice(0, 10)), before = aggregate(mine.slice(10));
  const delta = Object.fromEntries(METRICS.map(k => [k, before.totals.matches >= 3 && recent.metrics[k] !== null && before.metrics[k] !== null ? r2(recent.metrics[k] - before.metrics[k]) : null]));
  // Багийн харьцуулалт: Steam холбосон, энэ шүүлтүүрт ≥3 тоглолттой гишүүд
  const linked = users.filter(x => STEAM.test(String(x.steam_id || '')));
  const crewAgg = linked.map(x => rows.filter(r => r.steam_id === x.steam_id)).filter(rs => rs.length >= 3).map(aggregate);
  const crew = Object.fromEntries(METRICS.map(k => [k, all.totals.matches ? placement(all.metrics[k], crewAgg.map(a => a.metrics[k]).filter(v => v !== null)) : null]));
  return { user: { id: u.id, nick: u.nick, steamLinked: STEAM.test(String(u.steam_id || '')) }, filters: q, maps, metrics: all.metrics, totals: all.totals, delta, crew, crewSize: crewAgg.length,
    deltaBasis: { recent: Math.min(10, mine.length), before: Math.max(0, mine.length - 10) } };
}

module.exports = { statsFor, aggregate, placement, cleanQuery, METRICS };
