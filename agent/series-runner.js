/* =========================================================
 * BERX TOURNAMENT — цуврал тоглолтыг серверт явуулах (agent тал)
 * ---------------------------------------------------------
 *  • Map бүрийг ТУСАД НЬ MatchZy match config-оор (num_maps 1) ачаална → тал сонголтыг бид бүрэн удирдана:
 *      knife  → MatchZy knife round (ялагч .stay / .switch)
 *      swap   → өмнөх map-ын эхэлсэн талын ЭСРЭГ (жишээ: Баг 1 Map1-д T-ээс эхэлсэн → Map2-т CT-ээс)
 *  • Зөвхөн хоёр багийн SteamID64 + spectator-ууд config-д → MatchZy бусдыг серверт оруулахгүй (kick).
 *  • map_result бүрт дүн хадгална; BO1: 1, BO3: 2, BO5: 3 хожил → цуврал дуусна, тоглогчдыг серверээс гаргана.
 *    Үгүй бол NEXT_MAP_MS-ийн дараа дараагийн map автоматаар ачаалагдана.
 *  • Voice: warmup = бүгд бие биенээ сонсоно; live = зөвхөн багийнхан (going_live / round_start бүрт дахин тавина).
 *  • Төлөв .berx-series-state.json-д (agent restart-д тэсвэртэй). Нууц мэдээлэл хадгалахгүй.
 *  • Бүх RCON команд энд үүснэ; сайтаас ирсэн текст командад хэзээ ч шууд орохгүй (map → allowlist, нэр → цэвэрлэнэ).
 * ========================================================= */
'use strict';
const fs = require('fs');
const path = require('path');

const FORMATS = { bo1: 1, bo3: 3, bo5: 5 };
const WARMUP_VOICE = ['sv_alltalk 1', 'sv_deadtalk 1', 'sv_full_alltalk 1', 'sv_talk_enemy_living 1', 'sv_talk_enemy_dead 1'];
const LIVE_VOICE = ['sv_alltalk 0', 'sv_deadtalk 0', 'sv_full_alltalk 0', 'sv_talk_enemy_living 0', 'sv_talk_enemy_dead 0'];
const STEAM = /^7656119\d{10}$/;
const other = (s) => (s === 'CT' ? 'T' : 'CT');
const winsNeeded = (format) => Math.floor(FORMATS[format] / 2) + 1;
const cleanNick = (n) => String(n || '').replace(/["\\;\r\n]/g, '').slice(0, 24) || 'player';
const cleanTeam = (n, d) => String(n || '').replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 24) || d;
function normSide(v) {
  const s = String(v ?? '').toLowerCase();
  if (s === '3' || s === 'ct' || s.includes('counter')) return 'CT';
  if (s === '2' || s === 't' || s.includes('terror')) return 'T';
  return null;
}

// Map-ын эхлэх тал (MatchZy map_sides): knife | team1_ct | team2_ct
function sideFor(maps, idx, team1Start) {
  const m = maps[idx];
  if (!m || m.side !== 'swap') return 'knife';
  const prev = team1Start[idx - 1];
  if (prev !== 'CT' && prev !== 'T') return 'knife';      // өмнөх талыг мэдэхгүй бол таамаглахгүй — knife
  return other(prev) === 'CT' ? 'team1_ct' : 'team2_ct';
}
// Дүнгээс цувралын ялагч
function decide(results, format) {
  const w = { team1: 0, team2: 0 };
  for (const r of results) if (r && w[r.winner] !== undefined) w[r.winner]++;
  const need = winsNeeded(format);
  return { wins: w, winner: w.team1 >= need ? 'team1' : w.team2 >= need ? 'team2' : null };
}
// Сайтаас ирсэн цувралыг шалгаж зөвхөн хэрэгтэй, цэвэр утгыг авна
function validateSeries(s, mapsAllowed) {
  if (!s || typeof s !== 'object' || !/^[0-9a-f-]{36}$/.test(String(s.id || ''))) throw new Error('Цуврал олдсонгүй (сайтаас дахин ачаална уу)');
  if (!FORMATS[s.format]) throw new Error('Формат буруу');
  const maps = (Array.isArray(s.maps) ? s.maps : []).map(m => ({ map: String(m && m.map || ''), side: m && m.side === 'swap' ? 'swap' : 'knife' }));
  if (maps.length !== FORMATS[s.format] || maps.some(m => !mapsAllowed[m.map])) throw new Error('Цувралын map-ууд буруу');
  const roster = {};
  for (const k of ['team1', 'team2']) {
    roster[k] = (s.roster && Array.isArray(s.roster[k]) ? s.roster[k] : []).filter(p => STEAM.test(String(p && p.steamId || ''))).map(p => ({ steamId: String(p.steamId), nick: cleanNick(p.nick) })).slice(0, 5);
    if (!roster[k].length) throw new Error('Багт Steam холбосон тоглогч алга');
  }
  return { id: s.id, format: s.format, maps, roster, names: { team1: cleanTeam(s.names && s.names.team1, 'Team 1'), team2: cleanTeam(s.names && s.names.team2, 'Team 2') } };
}
function buildConfig(st, idx, opts = {}) {
  const pl = (arr) => Object.fromEntries(arr.map(p => [p.steamId, p.nick]));
  const spec = (opts.spectators || []).filter(p => STEAM.test(String(p.steamId || '')) && !st.roster.team1.concat(st.roster.team2).some(x => x.steamId === p.steamId));
  return {
    matchid: st.matchBase * 10 + idx, num_maps: 1, maplist: [opts.mapName], map_sides: [sideFor(st.maps, idx, st.team1Start)], skip_veto: true, clinch_series: true,
    players_per_team: Math.max(st.roster.team1.length, st.roster.team2.length),
    team1: { name: st.names.team1, players: pl(st.roster.team1) }, team2: { name: st.names.team2, players: pl(st.roster.team2) },
    spectators: { players: pl(spec.map(p => ({ steamId: p.steamId, nick: cleanNick(p.nick) }))) }
  };
}

function createSeriesRunner(o) {
  const file = o.stateFile || path.join(__dirname, '.berx-series-state.json');
  const NEXT_MAP_MS = o.nextMapMs ?? 15000, END_KICK_MS = o.endKickMs ?? 20000;
  let st = null, timer = null;
  try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); if (s && s.id) st = s; } catch (e) { /* анх удаа */ }
  const save = () => { try { if (st) fs.writeFileSync(file, JSON.stringify(st, null, 2)); else if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) { o.log('⚠ Цувралын төлөв хадгалагдсангүй:', e.message); } };
  const send = (cmds) => { for (const c of cmds) o.send(c); };
  const matchId = (idx) => String(st.matchBase * 10 + idx);

  async function loadMap(idx) {
    const id = st.maps[idx].map, mapName = o.mapName(id);
    const cfg = buildConfig(st, idx, { mapName, spectators: o.spectators ? o.spectators() : [] });
    const dir = path.join(o.cs2Dir, 'game', 'csgo');
    if (!fs.existsSync(dir)) throw new Error('CS2_DIR буруу: ' + dir);
    fs.writeFileSync(path.join(dir, 'berx_series.json'), JSON.stringify(cfg, null, 2));
    st.idx = idx; st.phase = 'warmup'; st.liveAt = null; st.loadedAt = Date.now(); save();
    o.log(`▶ Цуврал ${st.names.team1} vs ${st.names.team2} — Map ${idx + 1}/${st.maps.length}: ${mapName} (${cfg.map_sides[0]})`);
    send(WARMUP_VOICE);
    return ['matchzy_loadmatch berx_series.json'];
  }

  return {
    get state() { return st; },
    // Админ «Серверт ачаалах» — сайтын хамгийн сүүлийн цуврал (poll) ID таарах ёстой
    async load(series, mapsAllowed) {
      if (!o.cs2Dir) throw new Error('CS2_DIR тохируулаагүй (agent/.env)');
      const v = validateSeries(series, mapsAllowed);
      if (timer) { clearTimeout(timer); timer = null; }
      st = { ...v, idx: 0, phase: 'warmup', results: [], team1Start: [], winner: null, matchBase: Math.floor(Date.now() / 1000) % 1e8, startedAt: Date.now() };
      return loadMap(0);
    },
    cancel() { if (timer) { clearTimeout(timer); timer = null; } const had = !!st; st = null; save(); send(WARMUP_VOICE); return had; },
    // MatchZy event (зөвхөн одоогийн map-ын matchid)
    onEvent(e) {
      const ev = String(e && e.event || '').toLowerCase();
      // Voice: цувралаас үл хамааран Competitive тоглолт бүрт
      if (ev === 'going_live' || ev === 'round_start') send(LIVE_VOICE);
      else if (['map_result', 'series_end', 'series_start', 'match_config_load'].includes(ev)) send(WARMUP_VOICE);
      if (!st || st.phase === 'finished' || String(e.matchid) !== matchId(st.idx)) return false;
      const t1 = e.team1 || {}, t2 = e.team2 || {};
      if (ev === 'going_live') { st.phase = 'live'; st.liveAt = Date.now(); save(); return true; }
      if (ev === 'round_end' && st.liveAt) {
        // Баг 1-ийн ЭХЭЛСЭН тал = going_live-ийн дараах эхний round-ын тал (knife-ийн дараах сонголтыг ч тусгана)
        if (!st.team1Start[st.idx]) {
          let s = normSide(t1.side);
          if (!s && e.winner && (e.winner.team === 'team1' || e.winner.team === 'team2')) { const ws = normSide(e.winner.side); if (ws) s = e.winner.team === 'team1' ? ws : other(ws); }
          if (s) st.team1Start[st.idx] = s;
        }
        st.live = { score1: +t1.score || 0, score2: +t2.score || 0 }; save();
        return true;
      }
      if (ev === 'map_result') {
        const w = e.winner && (e.winner.team === 'team1' || e.winner.team === 'team2') ? e.winner.team : (+t1.score > +t2.score ? 'team1' : +t2.score > +t1.score ? 'team2' : null);
        st.results[st.idx] = { idx: st.idx, map: st.maps[st.idx].map, winner: w, score1: +t1.score || 0, score2: +t2.score || 0, team1Start: st.team1Start[st.idx] || null, ref: `matchzy:${e.matchid}:${e.map_number ?? 0}` };
        st.live = null;
        const d = decide(st.results, st.format);
        if (d.winner) {
          st.winner = d.winner; st.phase = 'finished'; st.finishedAt = Date.now(); save();
          const wn = st.names[d.winner], sc = `${d.wins[d.winner]}-${d.wins[d.winner === 'team1' ? 'team2' : 'team1']}`;
          o.log(`🏆 Цуврал дууслаа: ${wn} WIN ${sc}`);
          send([`say [BERX] ${wn.replace(/[";]/g, '')} WIN ${sc} - GG`]);
          timer = setTimeout(() => { timer = null; o.kickAll('Цуврал дууслаа').catch(err => o.log('⚠ Тоглогчдыг гаргах:', err.message)); }, END_KICK_MS);
        } else {
          st.phase = 'between'; save();
          const next = st.idx + 1, nm = o.mapName(st.maps[next].map);
          send([`say [BERX] Map ${next + 1}: ${nm} - ${Math.round(NEXT_MAP_MS / 1000)}s`]);
          timer = setTimeout(() => {
            timer = null;
            loadMap(next).then(cmds => { for (const c of cmds) o.exec(c); }).catch(err => o.log('⚠ Дараагийн map ачаалагдсангүй:', err.message));
          }, NEXT_MAP_MS);
        }
        return true;
      }
      return false;
    },
    // Энэ matchid-ийн map (тоглолтын түүхэд map нэрийг status уншилтаас хамааралгүй зөв бичнэ)
    mapFor(matchid) { if (!st) return null; const i = Number(matchid) - st.matchBase * 10; return Number.isInteger(i) && st.maps[i] ? o.mapName(st.maps[i].map) : null; },
    // Heartbeat → сайт
    status() {
      if (!st) return null;
      return { id: st.id, idx: st.idx, phase: st.phase, results: st.results.filter(Boolean), live: st.live || null, team1Start: st.team1Start, winner: st.winner, matchId: matchId(st.idx) };
    }
  };
}

module.exports = { createSeriesRunner, sideFor, decide, validateSeries, buildConfig, winsNeeded, normSide, WARMUP_VOICE, LIVE_VOICE };
