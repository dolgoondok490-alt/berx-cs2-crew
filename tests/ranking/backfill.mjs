// 009_roster_backfill.sql + scripts/roster-backfill.mjs — бодит PostgreSQL 16 (түр DB, SIMULATED өгөгдөл).
//   node tests/ranking/backfill.mjs   (PGHOST/PGPORT/PGUSER superuser)
import { execFileSync } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path'; import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { plan, sql as genSql } from '../../scripts/roster-backfill.mjs';
const require = createRequire(import.meta.url);
process.env.SUPABASE_URL = '';
const RK = require('../../lib/ranking.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
if (!process.env.PGHOST) { console.log('SKIP: PGHOST тохируулаагүй'); process.exit(0); }
const DB = 'berx_backfill_test_' + process.pid;
const run = (args) => execFileSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const psql = (s, db = DB) => run(['-d', db, '-c', s]);
const file = (f) => run(['-d', DB, '-f', f]);
const fails = (s) => { try { psql(s); return null; } catch (e) { return String(e.stderr || e.message); } };
const J = (x) => `$j$${JSON.stringify(x)}$j$::jsonb`;
const svc = (fn, p) => JSON.parse(psql(`set role service_role; select ${fn}(${J(p)})::text`).split('\n').pop());
const svcFails = (fn, p) => fails(`set role service_role; select ${fn}(${J(p)})`);
const asSvcFile = (f) => run(['-d', DB, '-c', 'set role service_role;', '-f', f]);
const snap = () => psql(`select (select count(*) from berx_rating_changes) || '/' || (select coalesce(sum(brp), 0) from berx_ratings) || '/' || (select count(*) from berx_ranked_matches where status = 'rated')`);

psql(`create database ${DB}`, 'postgres');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'berx-backfill-'));
try {
  for (const r of ['anon', 'authenticated', 'service_role']) psql(`do $$ begin if not exists (select 1 from pg_roles where rolname='${r}') then create role ${r} nologin${r === 'service_role' ? ' bypassrls' : ''}; end if; end $$`);
  const S = (n) => (76561198000000000n + BigInt(n)).toString();
  // u01..u08 бүртгэлтэй (S1..S8), S9/S10/S11 бүртгэлгүй
  psql(`create table users (id text primary key, nick text, login text, steam_id text unique);
        insert into users select 'u' || lpad(g::text, 2, '0'), 'P' || g, 'l' || g || '@x', (76561198000000000 + g)::text from generate_series(1, 8) g;
        grant select, insert, update, delete on users to service_role; revoke all on users from anon, authenticated;`);
  psql(`alter default privileges in schema public grant all on tables to service_role; alter default privileges in schema public grant all on sequences to service_role;`);
  for (const f of ['005_match_history', '006_rankings', '007_ranking_hardening', '008_historical_rating_import', '009_roster_backfill', '009_roster_backfill']) file(path.join(ROOT, 'supabase', f + '.sql'));
  ok(true, 'migration 005 → 009 ×2 (дахин ажиллуулахад аюулгүй)');
  ok(psql('select count(*) from berx_rating_changes') === '0', 'migration BRP өөрчлөөгүй');
  // Эхний BRP: u01=358 (бага), бусад 1000
  psql(`insert into berx_ratings (user_id, steam_id, brp, peak, created_at, updated_at) values ('u01', '${S(1)}', 358, 1000, 1, 1)`);

  /* ---------- SIMULATED 2026-12-05 Ranked тоглолтууд (agent 1.5.1: lock roster 0v0 → not_eligible/roster_size) ---------- */
  const UB = (hh, mm) => Date.UTC(2026, 11, 5, hh - 8, mm);
  let n = 0; const mid = () => `0e0e0e0e-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const P = (i, team, k, d, a, hs, dmg, rp) => [S(i), 'p' + i, team, k, d, a, hs, 0, dmg, rp, i <= 8 ? 'u' + String(i).padStart(2, '0') : null, i <= 8 ? 'P' + i : null];
  const matches = [];
  function add(mode, at, map, ct, t, ctIds, tIds, extra = {}) {
    const rp = ct + t, id = mid();
    const Pl = [...ctIds.map((i, j) => P(i, 'CT', 10 + (i * 3 + j) % 12, 12 + j, 2 + i % 4, 3 + i % 5, 1200 + i * 90, rp)), ...tIds.map((i, j) => P(i, 'T', 9 + (i * 5 + j) % 13, 13 + j, 1 + i % 5, 2 + i % 6, 1100 + i * 85, rp))];
    const m = { id, mode, source: mode === 'competitive' ? 'matchzy' : 'cs2log', map, status: 'completed', winner: ct > t ? 'CT' : 'T', score_ct: ct, score_t: t, rounds_played: rp, started_at: at, ended_at: at + rp * 100e3,
      duration_s: rp * 100, has_damage: true, target_rounds: mode === 'aim1v1' ? 30 : null, aim_weapon: mode === 'aim1v1' ? 'ak47' : null, P: Pl, ...extra };
    psql(`insert into berx_matches (id, server_id, source, mode, match_type, map, aim_weapon, target_rounds, status, started_at, ended_at, duration_s, rounds_played, score_ct, score_t, winner, player_count, has_damage, ingested_at, updated_at, lock, agent_version)
          values ('${id}', 'main', '${m.source}', '${mode}', '${extra.match_type || 'ranked'}', '${map}', ${m.aim_weapon ? `'${m.aim_weapon}'` : 'null'}, ${m.target_rounds || 'null'}, '${extra.status || 'completed'}', ${at}, ${m.ended_at}, ${m.duration_s}, ${rp}, ${ct}, ${t}, '${m.winner}', ${Pl.length}, true, 1, 1,
          '{"v":1,"type":"ranked","roster":{"CT":[],"T":[]},"agent":"1.5.1"}'::jsonb, '1.5.1');
          insert into berx_match_players (match_id, steam_id, name, team, kills, deaths, assists, headshot_kills, team_kills, damage, rounds_played, mode, status, started_at, result) values
          ${Pl.map(p => `('${id}', '${p[0]}', '${p[1]}', '${p[2]}', ${p[3]}, ${p[4]}, ${p[5]}, ${Math.min(p[6], p[3])}, 0, ${p[8]}, ${p[9]}, '${mode}', 'completed', ${at}, '${p[2] === m.winner ? 'win' : 'loss'}')`).join(',')};
          insert into berx_ranked_matches (match_id, mode, status, reason, formula, revision, note, decided_at, updated_at)
          values ('${id}', '${mode}', '${extra.decision || 'not_eligible'}', '${extra.reason || 'roster_size'}', '${mode === 'competitive' ? 'competitive-v1' : 'aim-fixed-v1'}', 1, '0v0', 1, 1);`);
    for (const p of m.P) p[6] = Math.min(p[6], p[3]);
    matches.push(m); return m;
  }
  const aim = add('aim1v1', UB(14, 51), 'aim_map1v1cfg', 30, 17, [1], [2]);
  const c1 = add('competitive', UB(15, 35), 'de_mirage', 13, 10, [1, 2, 3, 4, 9], [5, 6, 7, 8, 10]);
  const c2 = add('competitive', UB(16, 18), 'de_dust2', 13, 8, [5, 6, 7, 8, 10], [1, 2, 3, 4, 9]);
  const skipped = add('competitive', UB(19, 20), 'de_mirage', 10, 13, [1, 2, 3, 4, 5], [9, 10, 11, 12, 13]);   // admin алгассан (ялагч бүгд бүртгэлгүй)
  const casual = add('competitive', UB(17, 0), 'de_nuke', 13, 2, [1, 2, 3, 4, 5], [6, 7, 8, 9, 10], { match_type: 'casual' });
  const otherReason = add('competitive', UB(17, 40), 'de_inferno', 13, 2, [1, 2, 3, 4, 5], [6, 7, 8, 9, 10], { reason: 'unlinked_player' });
  const settings = { enabled: true, competitive: true, aim: true, enabled_at: 1794825315184, rules: { ...RK.DEFAULT_RULES, max_same_lineup_24h_competitive: 20 } };

  /* ---------- Тооцоолол ---------- */
  const pl = plan([aim, c1, c2], settings);
  ok(pl.length === 3 && pl[0].changes.length === 2 && pl[1].changes.length === 8 && pl[2].changes.length === 8, 'зөвхөн бүртгэлтэй тоглогчид (AIM 2, 5v5-д 8; бүртгэлгүй S9/S10 өөрчлөлтгүй)');
  ok(pl[0].changes.find(c => c.user_id === 'u01').delta_calc === 30 && pl[0].changes.find(c => c.user_id === 'u02').delta_calc === -30, 'AIM ±30');
  ok(pl[1].changes.every(c => (c.result === 'win' ? c.delta_calc >= 150 && c.delta_calc <= 230 : c.delta_calc <= -130 && c.delta_calc >= -200)), 'Competitive delta хязгаарт');
  const files = genSql(pl, { batch: 'roster-test', admin: 'u01', reason: 'Simulated roster 0v0 backfill test approval' });
  for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(tmp, f), s);

  /* ---------- Батлах ---------- */
  const before = snap();
  asSvcFile(path.join(tmp, '1_approve.sql'));
  ok(psql(`select count(*) || '/' || string_agg(status, ',') from berx_roster_backfill_manifest`) === '3/approved,approved,approved' && snap() === before, 'approve: manifest 3, BRP өөрчлөгдөөгүй');
  ok(/batch already exists/.test(svcFails('berx_roster_backfill_approve', { batch_id: 'roster-test', admin_id: 'u01', reason: 'again again again', matches: [{ match_id: skipped.id }] })), 'ижил batch дахин батлахгүй');
  ok(/not eligible: not_ranked/.test(svcFails('berx_roster_backfill_approve', { batch_id: 'b-casual', admin_id: 'u01', reason: 'casual should fail', matches: [{ match_id: casual.id }] })), 'Casual тоглолт → татгалзана');
  ok(/not eligible: not_roster_size_decision/.test(svcFails('berx_roster_backfill_approve', { batch_id: 'b-other', admin_id: 'u01', reason: 'other reason fails', matches: [{ match_id: otherReason.id }] })), 'roster_size биш шийдвэр → татгалзана');
  ok(/already|unique|duplicate/i.test(svcFails('berx_roster_backfill_approve', { batch_id: 'b-dup', admin_id: 'u01', reason: 'duplicate match id', matches: [{ match_id: aim.id }] })), 'нэг тоглолт хоёр batch-д орохгүй');
  ok(/differs from the reviewed dry run/.test(svcFails('berx_roster_backfill_approve', { batch_id: 'b-exp', admin_id: 'u01', reason: 'expectation mismatch', matches: [{ match_id: skipped.id, expect: { mode: 'competitive', score_ct: 13, score_t: 10, winner: 'CT' } }] })), 'оноо/ялагч dry run-тай таарахгүй → татгалзана');
  ok(/limited to 5 matches/.test(svcFails('berx_roster_backfill_approve', { batch_id: 'b-many', admin_id: 'u01', reason: 'too many matches', matches: [{ match_id: skipped.id }, { match_id: casual.id }, { match_id: otherReason.id }] })), 'нийт 5-аас илүү тоглолт батлахгүй');

  /* ---------- Хамгаалалт: өөрчлөлтийн шалгалт ---------- */
  const base = (mut) => { const p = JSON.parse(JSON.stringify({ batch_id: 'roster-test', admin_id: 'u01', reason: 'Simulated roster 0v0 backfill test approval', dry_run: true, matches: pl.map(m => ({ match_id: m.match_id, changes: m.changes })) })); mut(p); return p; };
  ok(/changes_must_cover_all_linked/.test(svcFails('berx_roster_backfill_import', base(p => p.matches[1].changes = p.matches[1].changes.filter(c => c.result === 'win')))), 'ялагдагч бүртгэлтэй тоглогчийг хасах (cherry-pick) боломжгүй');
  ok(/changes_must_cover_all_linked|changes_not_roster/.test(svcFails('berx_roster_backfill_import', base(p => p.matches[1].changes.push({ user_id: 'x', steam_id: S(9), result: 'win', score: 50, delta_calc: 190 })))), 'бүртгэлгүй тоглогчид BRP олгохгүй');
  ok(/delta_score_mismatch|delta_out_of_range/.test(svcFails('berx_roster_backfill_import', base(p => { p.matches[1].changes[0].delta_calc += 20; }))), 'зохиомол delta → татгалзана');
  ok(/wrong_result/.test(svcFails('berx_roster_backfill_import', base(p => { const c = p.matches[1].changes[0]; c.result = c.result === 'win' ? 'loss' : 'win'; c.delta_calc = -c.delta_calc; }))), 'үр дүн солих → татгалзана');
  ok(/aim_delta/.test(svcFails('berx_roster_backfill_import', base(p => { p.matches[0].changes[0].delta_calc = 31; }))), 'AIM ±30-аас өөр → татгалзана');
  ok(/match order|differs from manifest/.test(svcFails('berx_roster_backfill_import', base(p => p.matches.reverse()))), 'дараалал/ID manifest-ээс зөрвөл татгалзана');
  ok(snap() === before, 'алдаатай оролдлогууд BRP өөрчлөөгүй');

  /* ---------- Dry run → apply ---------- */
  const dry = JSON.parse(asSvcFile(path.join(tmp, '2_dry_run.sql')));
  ok(dry.dry_run === true && dry.awarded === false && dry.matches.length === 3 && snap() === before, 'dry run: тооцоо буцаана, юу ч бичээгүй');
  const u1dry = dry.matches.flatMap(m => m.changes).filter(c => c.user_id === 'u01').map(c => c.new_brp);
  ok(dry.matches[0].changes.find(c => c.user_id === 'u01').prev_brp === 358 && dry.matches[0].changes.find(c => c.user_id === 'u03') === undefined, 'dry run prev_brp = одоогийн BRP, тоглоогүй хүнд өөрчлөлтгүй');
  const res = JSON.parse(asSvcFile(path.join(tmp, '3_apply.sql')));
  ok(res.awarded === true && psql(`select count(*) from berx_rating_changes`) === '18' && psql(`select count(*) from berx_ranked_matches where status = 'rated' and reason = 'roster_backfill' and origin = 'roster_backfill'`) === '3', 'apply: 18 ledger мөр (2+8+8), 3 тоглолт rated · roster_backfill');
  ok(JSON.stringify(res.matches.flatMap(m => m.changes).filter(c => c.user_id === 'u01').map(c => c.new_brp)) === JSON.stringify(u1dry), 'apply = dry run (яг ижил дүн)');
  ok(psql(`select count(*) from berx_rating_changes where steam_id in ('${S(9)}', '${S(10)}')`) === '0' && psql(`select count(*) from berx_ratings where steam_id in ('${S(9)}', '${S(10)}')`) === '0', 'бүртгэлгүй тоглогчид BRP/рейтинг үүсээгүй');
  ok(psql(`select status || '/' || reason from berx_ranked_matches where match_id = '${skipped.id}'`) === 'not_eligible/roster_size' && psql(`select count(*) from berx_rating_changes where match_id = '${skipped.id}'`) === '0', 'алгассан Mirage хөндөгдөөгүй');
  ok(psql(`select string_agg(match_type || ':' || revision, ',' order by started_at) from berx_matches where id in ('${aim.id}', '${c1.id}', '${c2.id}')`) === 'ranked:1,ranked:1,ranked:1', 'тоглолтын төрөл/revision өөрчлөгдөөгүй');
  ok(psql(`select count(*) from berx_ratings where brp < 0 or peak < brp`) === '0', 'BRP ≥ 0, peak ≥ brp');
  ok(psql(`select count(*) from berx_ranking_audit where action in ('roster_backfill_approve', 'roster_backfill')`) === '4', 'audit: approve 1 + тоглолт бүр 1');
  const again = JSON.parse(asSvcFile(path.join(tmp, '3_apply.sql')));
  ok(again.already_imported === true && psql(`select count(*) from berx_rating_changes`) === '18', 'apply-г дахин ажиллуулахад давхар олгохгүй');
  ok(/backfill: .*not eligible|already_rated|not_roster_size_decision/.test(svcFails('berx_roster_backfill_approve', { batch_id: 'b-again', admin_id: 'u01', reason: 'rate same match twice', matches: [{ match_id: c1.id }] }) || ''), 'олгосон тоглолтыг дахин батлахгүй');

  /* ---------- Эрх / rollback ---------- */
  ok(/permission denied/.test(fails(`set role authenticated; select berx_roster_backfill_import('{}'::jsonb)`) || ''), 'authenticated эрхгүй');
  let rbErr = null; try { file(path.join(ROOT, 'supabase/009_roster_backfill_rollback.sql')); } catch (e) { rbErr = String(e.stderr || e.message); }
  ok(rbErr && /rollback refused/.test(rbErr) && psql(`select count(*) from berx_roster_backfill_manifest`) === '3', 'rollback: import хийсний дараа татгалзана (manifest хэвээр)');
} finally {
  psql(`drop database if exists ${DB}`, 'postgres');
}
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
