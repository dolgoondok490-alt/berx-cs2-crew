// 2026-12-05-ны "roster 0v0" Ranked тоглолтуудын BRP нөхөлт: тоглолтын өгөгдлөөс (сайтын /api/berx/matches/:id)
// одоогийн томъёо + дүрмээр өөрчлөлтийг тооцоолж, 009-ийн approve / dry-run / apply SQL-ийг үүсгэнэ.
// Зөвхөн БҮРТГЭЛТЭЙ тоглогчид BRP авна (admin шийдвэр 2026-12-06). node scripts/roster-backfill.mjs data.json out-dir
import { createRequire } from 'module'; import fs from 'fs'; import path from 'path';
const require = createRequire(import.meta.url);
process.env.SUPABASE_URL = process.env.SUPABASE_URL || '';
const RK = require('../lib/ranking.js');

export function plan(matches, settings) {
  const out = [];
  for (const m of matches.slice().sort((a, b) => a.started_at - b.started_at)) {
    const players = m.P.map(p => ({ steam_id: p[0], name: p[1], team: p[2], kills: p[3], deaths: p[4], assists: p[5], headshot_kills: p[6], team_kills: p[7], damage: p[8], rounds_played: p[9], uid: p[10], nick: p[11] }));
    const g = (t) => players.filter(p => p.team === t).map(p => p.steam_id);
    const lock = { v: 1, type: 'ranked', locked_at: m.started_at, agent: '1.5.1', roster: { CT: g('CT'), T: g('T') }, bots: 0, guard: { ok: true },
      rules: { mode: m.mode, map: m.map, ...(m.mode === 'competitive' ? { server_mode: 'competitive', cheats: false } : { weapon: m.aim_weapon, target_rounds: m.target_rounds }) } };
    const users = Object.fromEntries(players.map(p => [p.steam_id, { id: p.uid || 'UNLINKED-' + p.steam_id }]));
    // farming-ийн дүрмийг admin 20 болгосон; нөхөлтөд дараалсан lineup-ийг шалгалтад оруулахгүй (admin шийдвэр)
    const d = RK.decide({ ...m, lock, agent_version: '1.5.1' }, players, { settings, users, recentLineups: [], duplicateRef: false, now: m.ended_at });
    if (d.status !== 'rated') throw new Error(`${m.id}: ${d.status}/${d.reason} ${d.note || ''}`);
    const changes = d.changes.filter(c => !c.user_id.startsWith('UNLINKED'))
      .map(c => ({ user_id: c.user_id, steam_id: c.steam_id, result: c.result, score: c.score, delta_calc: c.delta_calc, detail: c.detail, reason: c.reason }));
    out.push({ match_id: m.id, mode: m.mode, map: m.map, started_at: m.started_at, expect: { mode: m.mode, score_ct: m.score_ct, score_t: m.score_t, winner: m.winner },
      changes, nicks: Object.fromEntries(players.map(p => [p.steam_id, p.nick || p.name])), unlinked: players.filter(p => !p.uid).map(p => p.name) });
  }
  return out;
}

const J = (x) => `$j$${JSON.stringify(x)}$j$::jsonb`;
export function sql(pl, { batch, admin, reason }) {
  const approve = { batch_id: batch, admin_id: admin, reason, matches: pl.map(m => ({ match_id: m.match_id, expect: m.expect })) };
  const imp = (dry) => ({ batch_id: batch, admin_id: admin, reason, dry_run: dry, matches: pl.map(m => ({ match_id: m.match_id, changes: m.changes })) });
  return {
    '1_approve.sql': `-- 1. Батлах (BRP өөрчлөхгүй): тоглолт, оноо, ялагч dry run-тай таарч байгаа эсэхийг шалгаад manifest үүсгэнэ\nselect berx_roster_backfill_approve(${J(approve)});\n`,
    '2_dry_run.sql': `-- 2. DRY RUN (юу ч бичихгүй): бүх шалгалт + яг ижил тооцоо. Үр дүнгийн prev_brp → new_brp-г шалгана\nselect jsonb_pretty(berx_roster_backfill_import(${J(imp(true))}));\n`,
    '3_apply.sql': `-- 3. ХЭРЭГЖҮҮЛЭХ (BRP олгоно, нэг transaction). Dry run зөв байсны дараа л ажиллуулна. Дахин ажиллуулахад аюулгүй (already_imported)\nselect jsonb_pretty(berx_roster_backfill_import(${J(imp(false))}));\n`
  };
}

if (process.argv[1] && process.argv[1].endsWith('roster-backfill.mjs')) {
  const [data, dir] = process.argv.slice(2);
  const settings = { enabled: true, competitive: true, aim: true, enabled_at: 1794825315184, rules: { ...RK.DEFAULT_RULES, max_same_lineup_24h_competitive: 20 } };
  const all = JSON.parse(fs.readFileSync(data, 'utf8'));
  const skip = new Set(['d863a757-4bcd-41bc-b471-65f28985c093']);   // Mirage 10:13 — admin алгасах шийдвэр (ялагч баг бүхэлдээ бүртгэлгүй)
  const pl = plan(all.filter(m => !skip.has(m.id)), settings);
  fs.mkdirSync(dir, { recursive: true });
  const files = sql(pl, { batch: 'roster-20261205', admin: '519d19ff-944f-4e47-a96c-306d452c1af4', reason: 'Agent 1.5.1 locked Ranked rosters 0v0 on 2026-12-05; admin approved BRP for registered players only (2026-12-06)' });
  for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), s);
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(pl, null, 1));
  for (const m of pl) console.log(m.map, m.expect.score_ct + ':' + m.expect.score_t, m.changes.map(c => `${m.nicks[c.steam_id]} ${c.delta_calc > 0 ? '+' : ''}${c.delta_calc}`).join(', '));
}
