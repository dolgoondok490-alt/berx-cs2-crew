/* =========================================================
 * BERX Agent — серверийн хандалт (whitelist + FACEIT cheat-ban)
 *  Сайт poll-ын хариунд { whitelist, faceit, steamIds, blocked, version } өгнө.
 *   • whitelist=true → cfg/MatchZy/whitelist.cfg-г бүртгэлтэй SteamID64-үүдээр (атомаар) бичиж,
 *     `matchzy_whitelist_enabled_default true` (MatchZy холбогдох бүрт файлыг уншиж, жагсаалтад үгүй бол kick).
 *     Аль хэдийн серверт байгаа бүртгэлгүй тоглогчийг agent kick хийнэ.
 *   • blocked (FACEIT идэвхтэй cheat ban) → whitelist унтраалттай байсан ч kick.
 *   • Анхны whitelist.cfg-г нэг удаа whitelist.cfg.berx-original болгон хадгална.
 *   • Хоосон жагсаалтаар whitelist асаахгүй (хэнийг ч оруулахгүй болохоос сэргийлнэ).
 * ========================================================= */
'use strict';
const fs = require('fs');
const path = require('path');
const HEADER = '// BERX ARENA — сайтаас автоматаар шинэчлэгдэнэ (гараар бүү засварла). Мөр бүр SteamID64.';
const STEAM = /^7656119\d{10}$/;
const clean = (a) => [...new Set((Array.isArray(a) ? a : []).map(String).filter(s => STEAM.test(s)))].sort();

function whitelistText(ids) { return [HEADER, ...clean(ids)].join('\n') + '\n'; }

function createAccess({ cs2Dir, send, kick, log = () => {}, now = Date.now, fsImpl = fs, reassertMs = 60e3, kickEveryMs = 30e3 }) {
  const file = cs2Dir ? path.join(cs2Dir, 'game', 'csgo', 'cfg', 'MatchZy', 'whitelist.cfg') : null;
  const st = { version: null, want: null, ids: new Set(), blocked: new Set(), flag: null, flagAt: 0, map: null, kicked: {}, warnedNoDir: false };

  function writeList(ids) {
    if (!file) { if (!st.warnedNoDir) { st.warnedNoDir = true; log('⚠ Whitelist: CS2_DIR тохируулаагүй — whitelist.cfg бичих боломжгүй (зөвхөн agent kick хийнэ)'); } return false; }
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    const backup = file + '.berx-original';
    if (fsImpl.existsSync(file) && !fsImpl.existsSync(backup)) {
      const cur = fsImpl.readFileSync(file, 'utf8');
      if (!cur.startsWith(HEADER)) fsImpl.copyFileSync(file, backup);
    }
    const tmp = file + '.berx-tmp';
    fsImpl.writeFileSync(tmp, whitelistText(ids), 'utf8');
    fsImpl.renameSync(tmp, file);
    return true;
  }

  // acc: сайтын хариу; players: [{ steamId, name, bot }]; map: одоогийн map
  async function apply(acc, players, map) {
    if (!acc || typeof acc !== 'object' || typeof acc.version !== 'string') return;
    const ids = clean(acc.steamIds), blocked = clean(acc.blocked);
    const want = acc.whitelist === true && ids.length > 0;
    if (acc.version !== st.version) {
      if (want) writeList(ids);
      const first = st.version === null;
      st.version = acc.version; st.ids = new Set(ids); st.blocked = new Set(blocked); st.mode = ['closed', 'casual', 'tournament'].includes(acc.mode) ? acc.mode : null;
      if (first || want !== st.want || ids.length !== st.idsLen || blocked.length !== st.blockedLen)
        log(`🛡 Серверийн хандалт: whitelist ${want ? `АСААЛТТАЙ (${ids.length} бүртгэлтэй тоглогч)` : 'унтраалттай'}${acc.faceit ? ` · FACEIT cheat-ban шүүлтүүр (${blocked.length} блоклосон)` : ''}`);
      st.want = want; st.idsLen = ids.length; st.blockedLen = blocked.length;
    }
    // MatchZy-ийн тохиргоо plugin/config дахин ачаалахад false болж магадгүй → асаалттай үед тогтмол дахин тавина
    const t = now();
    if (st.flag !== want || map !== st.map || (want && t - st.flagAt > reassertMs)) {
      await send(`matchzy_whitelist_enabled_default ${want ? 'true' : 'false'}`);
      st.flag = want; st.flagAt = t; st.map = map;
    }
    for (const p of players || []) {
      if (!p || p.bot || !STEAM.test(String(p.steamId || ''))) continue;
      // Шалтгаан нь сайтын «серверийн горим»-оос хамаарна (сайт 1.7+: acc.mode)
      const notListed = st.mode === 'closed' ? 'сервер одоогоор хаалттай (админ нээгээгүй)' : st.mode === 'tournament' ? 'энэ тоглолтод зөвхөн тэмцээний багийн гишүүд орно' : 'BERX сайтад бүртгэлгүй (Steam холбоогүй)';
      const why = st.blocked.has(p.steamId) ? 'FACEIT дээр cheat-ээр ban-тай' : want && !st.ids.has(p.steamId) ? notListed : null;
      if (!why) continue;
      if (st.kicked[p.steamId] && t - st.kicked[p.steamId] < kickEveryMs) continue;
      st.kicked[p.steamId] = t;
      try { await kick(p, why); log(`⛔ ${p.name || p.steamId} серверээс гаргалаа — ${why}`); }
      catch (e) { log(`⚠ Хандалтын kick амжилтгүй (${p.name || p.steamId}): ${e.message}`); }
    }
  }
  return { apply, state: st, file };
}

module.exports = { createAccess, whitelistText, HEADER };
