// BERX Agent status.js — CS2 `status` мөр задлах, kick-ийн userid-г нэрээр (яг ганц) тодорхойлох
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { parseStatusRows, findUserid } = require('../../agent/status.js');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const out = `Server:  Running [0.0.0.0:27015]
hostname: BERX ARENA
---------players--------
  id     time ping loss      state   rate adr name
65535 [NoChan]    0    0 challenging      0unknown ''
    2    02:34   23    0     active 786432 10.66.66.1:27005 'Tootooroo'
    3    01:10   41    0     active 786432 10.66.66.1:27006 'Kuush'
    4      BOT    0    0     active      0 'Abe'
    5    00:40   30    0     active 786432 10.66.66.1:27007 'Twin'
    6    00:41   31    0     active 786432 10.66.66.1:27008 'Twin'
    7    00:12   18    0     active 786432 10.66.66.1:27009 'Name with 'quote' and spaces'
#end`;
const rows = parseStatusRows(out.replace(/\n/g, '\r\n'));
ok(rows.length === 6 && rows[0].userid === 2 && rows[0].name === 'Tootooroo', 'мөрүүд (CRLF), 65535 (challenging) хасагдсан');
ok(rows.find(r => r.userid === 4).bot === true, 'BOT мөр bot гэж танигдана');
ok(findUserid('Kuush', rows).userid === 3, 'нэрээр яг ганц → userid');
ok(/Ижил нэртэй/.test(findUserid('Twin', rows).error), 'ижил нэр 2 → алдаа (буруу хүнийг kick хийхгүй)');
ok(findUserid('Abe', rows).error, 'bot-ыг kick-ийн зорилтоор сонгохгүй');
ok(findUserid("Name with 'quote' and spaces", rows).userid === 7, 'хашилт/зайтай нэр');
ok(/олдсонгүй/.test(findUserid('Nobody', rows).error) && /олдсонгүй/.test(findUserid(null, rows).error), 'байхгүй/нэргүй → олдсонгүй');
ok(parseStatusRows('').length === 0 && parseStatusRows(null).length === 0, 'хоосон хариу');
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
