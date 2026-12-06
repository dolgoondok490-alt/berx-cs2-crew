// BRP статистик (lib/brp-stats.js) — цэвэр функцийн unit тест. Хүлээгдэж буй утгыг гараар тооцсон.
//   node tests/ranking/brp-stats.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const S = require('../../lib/brp-stats.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };

console.log('== aggregate');
const rows = [
  { kills: 20, deaths: 10, assists: 5, headshot_kills: 10, team_kills: 0, damage: 2000, mvp: 3, rounds_played: 20, result: 'win', has_damage: true },
  { kills: 10, deaths: 20, assists: 3, headshot_kills: 2, team_kills: 2, damage: 1000, mvp: 1, rounds_played: 20, result: 'loss', has_damage: true },
  { kills: 6, deaths: 6, assists: 0, headshot_kills: 9, team_kills: 0, damage: null, mvp: null, rounds_played: 10, result: 'draw', has_damage: false }
];
const a = S.aggregate(rows);
// kills: 20 + (10-2) + 6 = 34; deaths 36; HS: 10 + 2 + min(9,6)=6 → 18 → 52.94%; ADR: 3000/40 = 75 (damage-гүй тоглолт тооцохгүй)
ok(a.totals.kills === 34 && a.totals.deaths === 36 && a.totals.headshots === 18, 'нийлбэр: team kill хасагдсан, HS ≤ kill');
ok(a.metrics.kd === 0.94 && a.metrics.hs === 52.94 && a.metrics.adr === 75, `K/D 0.94, HS 52.94%, ADR 75 (${a.metrics.kd}, ${a.metrics.hs}, ${a.metrics.adr})`);
ok(a.metrics.winRate === 50 && a.totals.wins === 1 && a.totals.losses === 1, 'win rate: тэнцээ тооцохгүй (1/2 = 50%)');
ok(a.metrics.kpr === 0.68 && a.metrics.apr === 0.16, 'K/R 34/50, Assist/round 8/50');
ok(a.metrics.mvp === 2 && a.totals.mvps === 4, 'MVP: бүртгэгдсэн тоглолтоор дундаж (null алгасна)');
const e = S.aggregate([]);
ok(S.METRICS.every(k => e.metrics[k] === null) && e.totals.matches === 0, 'хоосон → бүх хэмжүүр null (зохиохгүй)');

console.log('\n== placement');
const p = S.placement(5, [1, 2, 3, 4, 5, 6]);
ok(p.p === 0.75 && p.min === 1 && p.max === 6 && p.n === 6 && p.lo <= p.hi, `байр 0.75 (${JSON.stringify(p)})`);
ok(S.placement(3, [3]) === null && S.placement(null, [1, 2, 3]) === null, '<2 гишүүн эсвэл утгагүй → null');

console.log('\n== cleanQuery');
const q = S.cleanQuery({ type: 'x', range: '999', mode: "aim1v1'; drop", map: 'de_mirage' });
ok(q.type === 'all' && q.range === 'all' && q.mode === 'competitive' && q.map === 'de_mirage', 'буруу утга → анхдагч; map зөвшөөрсөн');
ok(S.cleanQuery({ map: '../etc' }).map === 'all' && S.cleanQuery({ mode: 'aim2v2', range: '7', type: 'ranked' }).mode === 'aim2v2', 'map injection хаагдсан; зөв утга хадгалагдана');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
