// BERX TOURNAMENT — agent/series-runner.js: MatchZy config, тал солих, дараагийн map, цуврал дуусах, voice
//   node tests/server/series-runner-unit.mjs
import { createRequire } from 'module'; import fs from 'fs'; import os from 'os'; import path from 'path';
const require = createRequire(import.meta.url);
const R = require('../../agent/series-runner.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const MAPS = { mirage: 'de_mirage', inferno: 'de_inferno', ancient: 'de_ancient', nuke: 'de_nuke', anubis: 'de_anubis', dust2: 'de_dust2', cache: 'de_cache' };
const S = (n) => (76561198000000000n + BigInt(n)).toString();
const series = (format, maps) => ({ id: '11111111-2222-4333-8444-555555555555', status: 'ready', format, names: { team1: 'Team BaDU', team2: 'Team DUKK"; quit' },
  roster: { team1: [{ steamId: S(1), nick: 'BaDU' }, { steamId: S(2), nick: 'Hercules' }], team2: [{ steamId: S(3), nick: 'DUKK' }, { steamId: 'bad', nick: 'x' }] }, maps });

console.log('== цэвэр функц');
ok(R.sideFor([{ side: 'knife' }], 0, []) === 'knife', 'Map1: knife');
ok(R.sideFor([{ side: 'knife' }, { side: 'swap' }], 1, ['T']) === 'team1_ct' && R.sideFor([{ side: 'knife' }, { side: 'swap' }], 1, ['CT']) === 'team2_ct', 'swap: Баг1 Map1-д T → Map2-т CT; CT → T');
ok(R.sideFor([{ side: 'knife' }, { side: 'swap' }], 1, []) === 'knife', 'өмнөх тал тодорхойгүй бол таамаглахгүй (knife)');
ok(R.decide([{ winner: 'team1' }, { winner: 'team2' }], 'bo3').winner === null && R.decide([{ winner: 'team1' }, { winner: 'team2' }, { winner: 'team2' }], 'bo3').winner === 'team2', 'BO3: 2 хожил');
ok(R.decide([{ winner: 'team1' }], 'bo1').winner === 'team1' && R.decide([{ winner: 'team1' }, { winner: 'team1' }], 'bo5').winner === null, 'BO1: 1, BO5: 3 хожил');
let thrown = ''; try { R.validateSeries({ ...series('bo3', [{ map: 'mirage', side: 'knife' }, { map: 'train', side: 'swap' }, { map: 'ancient', side: 'knife' }]) }, MAPS); } catch (e) { thrown = e.message; }
ok(/map-ууд буруу/.test(thrown), 'allowlist-д байхгүй map (train) татгалзана');
const v = R.validateSeries(series('bo1', [{ map: 'mirage', side: 'knife' }]), MAPS);
ok(v.roster.team2.length === 1 && v.names.team2 === 'Team DUKK quit', 'буруу SteamID хасагдсан, нэрээс ";\\" цэвэрлэгдсэн');

console.log('\n== runner: BO3');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'berx-sr-')); fs.mkdirSync(path.join(dir, 'game', 'csgo'), { recursive: true });
const sent = [], execd = [], logs = []; let kicked = 0;
const mk = () => R.createSeriesRunner({ cs2Dir: dir, stateFile: path.join(dir, 'state.json'), log: (...a) => logs.push(a.join(' ')), send: (c) => sent.push(c), exec: async (c) => execd.push(c),
  mapName: (id) => MAPS[id], spectators: () => [{ steamId: S(9), nick: 'Spec' }, { steamId: S(1), nick: 'dup' }], kickAll: async () => { kicked++; }, nextMapMs: 30, endKickMs: 30 });
let run = mk();
const cmds = await run.load(series('bo3', [{ map: 'mirage', side: 'knife' }, { map: 'inferno', side: 'swap' }, { map: 'ancient', side: 'knife' }]), MAPS);
const cfg = () => JSON.parse(fs.readFileSync(path.join(dir, 'game', 'csgo', 'berx_series.json'), 'utf8'));
let c = cfg();
ok(JSON.stringify(cmds) === '["matchzy_loadmatch berx_series.json"]', 'команд: matchzy_loadmatch berx_series.json');
ok(c.num_maps === 1 && c.maplist[0] === 'de_mirage' && c.map_sides[0] === 'knife' && c.team1.name === 'Team BaDU' && Object.keys(c.team1.players).length === 2 && Object.keys(c.team2.players).length === 1,
  'Map1 config: Mirage, knife, зөвхөн хоёр багийн SteamID');
ok(Object.keys(c.spectators.players).join() === S(9) && Number.isInteger(c.matchid), 'spectator (багт байгаа хүн давхардахгүй), matchid тоо');
ok(R.WARMUP_VOICE.every(x => sent.includes(x)), 'warmup: бүгд бие биенээ сонсоно (sv_alltalk 1 ...)');
const mid = (i) => String(c.matchid - (c.matchid % 10) + i);
sent.length = 0; run.onEvent({ event: 'going_live', matchid: mid(0) });
ok(R.LIVE_VOICE.every(x => sent.includes(x)) && run.status().phase === 'live', 'going_live: зөвхөн багийнхан сонсоно (sv_alltalk 0, enemy talk 0)');
ok(run.onEvent({ event: 'round_end', matchid: '999', team1: { score: 5 } }) === false, 'өөр matchid-ийн event тоологдохгүй');
run.onEvent({ event: 'round_end', matchid: mid(0), winner: { side: '3', team: 'team2' }, team1: { score: 0 }, team2: { score: 1 } });
ok(run.state.team1Start[0] === 'T', 'knife-ийн дараах эхний round: Баг 2 CT-ээр хожсон → Баг 1 T-ээс эхэлсэн');
run.onEvent({ event: 'round_end', matchid: mid(0), winner: { side: '2', team: 'team1' }, team1: { score: 1 }, team2: { score: 1 } });
ok(run.state.team1Start[0] === 'T' && run.status().live.score1 === 1, 'эхний талыг дахин дарж бичихгүй, live оноо');
sent.length = 0;
run.onEvent({ event: 'map_result', matchid: mid(0), map_number: 0, winner: { team: 'team1' }, team1: { score: 13 }, team2: { score: 9 } });
ok(run.status().phase === 'between' && run.status().results[0].winner === 'team1' && run.status().results[0].ref === `matchzy:${mid(0)}:0` && sent.some(x => /Map 2: de_inferno/.test(x)), 'Map1 дүн: Team BaDU 13-9, дараагийн map-ыг чатад зарласан');
await sleep(80);
c = cfg();
ok(c.maplist[0] === 'de_inferno' && c.map_sides[0] === 'team1_ct' && execd.includes('matchzy_loadmatch berx_series.json') && run.status().idx === 1, 'Map2 автоматаар: Inferno, Баг 1 талаа сольж CT-ээс (team1_ct)');
// restart-д тэсвэртэй
run = mk(); ok(run.state && run.state.idx === 1 && run.state.results[0].score1 === 13, 'agent restart: цувралын төлөв сэргэсэн');
run.onEvent({ event: 'going_live', matchid: mid(1) });
run.onEvent({ event: 'map_result', matchid: mid(1), map_number: 0, winner: { team: 'team2' }, team1: { score: 10 }, team2: { score: 13 } });
await sleep(80); c = cfg();
ok(c.maplist[0] === 'de_ancient' && c.map_sides[0] === 'knife', 'Map3 decider: Ancient, knife');
run.onEvent({ event: 'going_live', matchid: mid(2) });
sent.length = 0;
run.onEvent({ event: 'map_result', matchid: mid(2), map_number: 0, winner: { team: 'team2' }, team1: { score: 7 }, team2: { score: 13 } });
const st = run.status();
ok(st.phase === 'finished' && st.winner === 'team2' && st.results.length === 3 && sent.some(x => /WIN 2-1/.test(x)), 'цуврал дууссан: Team DUKK WIN 2-1 (чатад)');
await sleep(80);
ok(kicked === 1, 'дууссаны дараа тоглогчдыг серверээс гаргасан');
ok(run.onEvent({ event: 'map_result', matchid: mid(2), winner: { team: 'team1' } }) === false && run.status().winner === 'team2', 'дууссаны дараах event нөлөөлөхгүй');
ok(run.cancel() === true && run.status() === null && !fs.existsSync(path.join(dir, 'state.json')), 'цуцлах: төлөв арилна');

console.log('\n== BO1');
run = mk(); kicked = 0;
await run.load(series('bo1', [{ map: 'nuke', side: 'knife' }]), MAPS); c = cfg();
run.onEvent({ event: 'going_live', matchid: String(c.matchid) });
run.onEvent({ event: 'map_result', matchid: String(c.matchid), map_number: 0, winner: { team: 'team1' }, team1: { score: 13 }, team2: { score: 4 } });
await sleep(80);
ok(run.status().winner === 'team1' && kicked === 1, 'BO1: 1 хожилд дуусч, тоглогчдыг гаргасан');
ok(logs.every(l => !/quit/.test(l) || /Team DUKK quit/.test(l)), 'log-д тушаал шингээгүй');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
