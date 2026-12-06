// BERX TOURNAMENT — veto логик (lib/series.js), цэвэр функцийн unit тест
//   node tests/server/series-unit.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const S = require('../../lib/series.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

ok(JSON.stringify(S.POOL) === '["mirage","inferno","nuke","ancient","anubis","dust2","cache"]', 'map pool 7: Train-ийн оронд Cache');

function run(format, picks) {
  let s = { ...S.fresh(format), status: 'veto', roster: { team1: [{ userId: 'a', nick: 'BaDU' }], team2: [{ userId: 'b', nick: 'DUKK' }] } };
  const steps = [];
  for (const m of picks) { const st = S.nextStep(s); steps.push(`${st.team === 'team1' ? 1 : 2}${st.act === 'ban' ? 'B' : 'P'}`); s = S.applyVeto(s, st.team, m); }
  return { s, steps: steps.join(' ') };
}
console.log('== BO1');
let r = run('bo1', ['nuke', 'cache', 'anubis', 'dust2', 'ancient', 'inferno']);
ok(r.steps === '1B 2B 1B 2B 1B 2B', 'BO1 дараалал: ээлжлэн 3, 3 ban (' + r.steps + ')');
ok(r.s.status === 'ready' && r.s.maps.length === 1 && r.s.maps[0].map === 'mirage' && r.s.maps[0].by === 'decider' && r.s.maps[0].side === 'knife', 'BO1: үлдсэн 1 map (Mirage), knife');

console.log('\n== BO3');
r = run('bo3', ['mirage', 'inferno', 'nuke', 'cache', 'anubis', 'dust2']);
ok(r.steps === '1P 2P 1B 2B 1B 2B', 'BO3 дараалал: 1, 1 pick → ээлжлэн ban (' + r.steps + ')');
ok(JSON.stringify(r.s.maps.map(m => [m.map, m.by, m.side])) === '[["mirage","team1","knife"],["inferno","team2","swap"],["ancient","decider","knife"]]',
  'BO3: Map1 = Баг1 pick (knife), Map2 = Баг2 pick (тал солино), Map3 = decider (knife)');

console.log('\n== BO5');
r = run('bo5', ['mirage', 'inferno', 'cache', 'nuke', 'dust2', 'ancient']);
ok(r.steps === '1P 2P 1B 2P 2B 1P', 'BO5 дараалал: 1,1 pick → Баг1 ban → Баг2 pick, ban → Баг1 pick (' + r.steps + ')');
ok(JSON.stringify(r.s.maps.map(m => [m.map, m.by, m.side])) === '[["mirage","team1","knife"],["inferno","team2","swap"],["nuke","team2","swap"],["ancient","team1","swap"],["anubis","decider","knife"]]',
  'BO5: 4 pick + decider; эхний ба decider knife, дунд нь тал солино');

console.log('\n== хамгаалалт');
let s = { ...S.fresh('bo3'), status: 'veto', roster: { team1: [], team2: [] } };
ok(throws(() => S.applyVeto(s, 'team2', 'mirage'), /ээлж биш/), 'ээлж биш баг veto хийж чадахгүй');
s = S.applyVeto(s, 'team1', 'mirage');
ok(throws(() => S.applyVeto(s, 'team2', 'mirage'), /сонгох боломжгүй/), 'сонгогдсон map-ыг дахин сонгох боломжгүй');
ok(throws(() => S.applyVeto(s, 'team2', 'train'), /сонгох боломжгүй/), 'pool-д байхгүй map (Train) боломжгүй');
ok(throws(() => S.applyVeto({ ...S.fresh('bo3') }, 'team1', 'mirage'), /идэвхгүй/), 'setup төлөвт veto боломжгүй');
ok(S.cleanName('  Team  BADU!!<b> ') === 'Team BADUb' && S.cleanName('x') === null && S.cleanName('А'.repeat(40)).length === 24, 'багийн нэр цэвэрлэгдэнэ (HTML тэмдэгт, урт)');
const n = S.displayNames({ ...S.fresh(), names: { team1: null, team2: 'Bad Boys' } }, { CT: [{ userId: 'a', nick: 'BaDU' }, { userId: 'c', nick: 'x' }], T: [] });
ok(n.team1 === 'Team BaDU' && n.team2 === 'Bad Boys', 'нэр: автомат «Team <1-р слот>», эсвэл admin-ий нэр');
const v = S.view({ ...S.fresh('bo3'), status: 'veto', roster: { team1: [{ userId: 'a', nick: 'BaDU' }], team2: [{ userId: 'b', nick: 'DUKK' }] } }, {}, { id: 'b' });
ok(v.turn.team === 'team1' && v.turn.mine === false && v.captain.team1 === 'a' && v.myTeam === 'team2', 'view: ээлж, ахлагч, миний баг');
ok(S.view({ ...S.fresh('bo3'), status: 'veto', roster: { team1: [{ userId: 'a', nick: 'BaDU' }], team2: [] } }, {}, { id: 'a' }).turn.mine === true, 'ахлагч өөрийн ээлжинд veto хийж чадна');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
