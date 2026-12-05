/* =========================================================
 * BERX Agent — CS2 `status` мөрийн задлал + userid тодорхойлох (цэвэр функц, I/O-гүй)
 *  Жинхэнэ CS2-ийн status_json тоглогчийн SteamID өгдөг ч userid/баг өгөхгүй байж болно.
 *  Энгийн `status`-ийн мөр:  "    2    02:34   23    0     active 786432 1.2.3.4:27005 'Name'"
 *  Kick-д userid хэрэгтэй үед status_json-ийн нэрийг энэ жагсаалттай ЯГ ганц таарсан үед л холбоно.
 * ========================================================= */
'use strict';
const ROW = /^\s*(\d+)\s+(\S+)\s+(\d+)\s+(\d+)\s+(\w+)\s+\d+\s*(\S*)\s+'(.*)'\s*$/;
function parseStatusRows(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(ROW);
    if (m && m[1] !== '65535') rows.push({ userid: +m[1], ping: +m[3], name: m[7], bot: m[6] === '' || /BOT/i.test(m[2]), steamId: null, team: null });
  }
  return rows;
}
// → { userid } | { error }
function findUserid(name, rows) {
  if (!name) return { error: 'Тоглогч серверт олдсонгүй' };
  const hits = (rows || []).filter(r => !r.bot && r.name === name);
  if (hits.length === 1) return { userid: hits[0].userid };
  if (hits.length > 1) return { error: `Ижил нэртэй (${name}) ${hits.length} тоглогч байна — userid тодорхойгүй` };
  return { error: 'Тоглогч серверт олдсонгүй (status)' };
}
module.exports = { parseStatusRows, findUserid };
