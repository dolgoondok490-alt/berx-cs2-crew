// Серверийн хандалт — agent/access.js (whitelist.cfg, kick) + сайтын FACEIT cheat-ban задлал. node tests/server/access-unit.mjs
import { createRequire } from 'module'; import fs from 'fs'; import os from 'os'; import path from 'path';
const require = createRequire(import.meta.url);
const { createAccess, HEADER } = require('../../agent/access.js');
const { activeCheatBan } = require('../../lib/server.js');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const S = (n) => (76561198000000000n + BigInt(n)).toString();

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'berx-access-'));
const mz = path.join(dir, 'game', 'csgo', 'cfg', 'MatchZy'); fs.mkdirSync(mz, { recursive: true });
fs.writeFileSync(path.join(mz, 'whitelist.cfg'), 'Steamid1\nSteamid2\n');
let clock = 1e6; const sent = [], kicked = [], logs = [];
const ac = createAccess({ cs2Dir: dir, send: async (c) => sent.push(c), kick: async (p, why) => kicked.push([p.steamId, why]), log: (m) => logs.push(m), now: () => clock });
const file = path.join(mz, 'whitelist.cfg');
const P = (n, extra = {}) => ({ steamId: S(n), name: 'p' + n, bot: false, ...extra });

// 1. Асаах → файл, header, анхны файлын backup, flag, бүртгэлгүйг kick
await ac.apply({ whitelist: true, faceit: false, steamIds: [S(2), S(1), 'bad', S(1)], blocked: [], version: 'v1' }, [P(1), P(9), { steamId: '0', name: 'BOT', bot: true }], 'de_mirage');
const txt = fs.readFileSync(file, 'utf8');
ok(txt.startsWith(HEADER) && txt.trim().split('\n').slice(1).join(',') === [S(1), S(2)].join(','), 'whitelist.cfg: header + эрэмбэлсэн, давхардалгүй, буруу ID-гүй SteamID64');
ok(fs.readFileSync(file + '.berx-original', 'utf8') === 'Steamid1\nSteamid2\n', 'анхны whitelist.cfg-г нэг удаа backup хийсэн');
ok(sent.includes('matchzy_whitelist_enabled_default true'), 'MatchZy whitelist асаасан');
ok(kicked.length === 1 && kicked[0][0] === S(9) && /бүртгэлгүй/.test(kicked[0][1]), 'серверт байсан бүртгэлгүй тоглогчийг kick (бүртгэлтэй, bot-д хүрэхгүй)');
ok(logs.some(l => /whitelist АСААЛТТАЙ \(2 бүртгэлтэй/.test(l)), 'log: whitelist асаалттай');

// 2. Ижил хувилбар → файл дахин бичихгүй, 30с дотор дахин kick хийхгүй, 60с-ийн дараа flag дахин тавина
const m1 = fs.statSync(file).mtimeMs; fs.writeFileSync(file + '.berx-original', 'KEEP');
clock += 10e3; await ac.apply({ whitelist: true, faceit: false, steamIds: [S(1), S(2)], blocked: [], version: 'v1' }, [P(9)], 'de_mirage');
ok(kicked.length === 1 && fs.readFileSync(file + '.berx-original', 'utf8') === 'KEEP' && fs.statSync(file).mtimeMs === m1, 'ижил хувилбар: файл/backup хөндөхгүй, 30с дотор давтан kick хийхгүй');
const nTrue = sent.filter(c => c.endsWith('true')).length;
clock += 61e3; await ac.apply({ whitelist: true, faceit: false, steamIds: [S(1), S(2)], blocked: [], version: 'v1' }, [P(9)], 'de_mirage');
ok(sent.filter(c => c.endsWith('true')).length === nTrue + 1 && kicked.length === 2, '60с-ийн дараа flag дахин (MatchZy reload-оос хамгаална), дахин орсон бүртгэлгүйг kick');

// 3. Шинэ хүн бүртгүүлэв → файл шинэчлэгдэнэ, kick хийхгүй
clock += 5e3; await ac.apply({ whitelist: true, faceit: false, steamIds: [S(1), S(2), S(9)], blocked: [], version: 'v2' }, [P(9)], 'de_mirage');
ok(fs.readFileSync(file, 'utf8').includes(S(9)) && kicked.length === 2, 'шинэ бүртгэл → whitelist.cfg шинэчлэгдсэн, kick хийхгүй');

// 4. Хоосон жагсаалт → хэнийг ч оруулахгүй болгохгүй (whitelist асаахгүй)
clock += 5e3; await ac.apply({ whitelist: true, faceit: false, steamIds: [], blocked: [], version: 'v3' }, [P(5)], 'de_mirage');
ok(sent[sent.length - 1] === 'matchzy_whitelist_enabled_default false' && kicked.length === 2, 'хоосон жагсаалт → whitelist унтраана, kick хийхгүй');

// 5. Whitelist унтраалттай ч FACEIT cheat-ban-тайг kick
clock += 5e3; await ac.apply({ whitelist: false, faceit: true, steamIds: [S(1), S(2)], blocked: [S(7)], version: 'v4' }, [P(7), P(8)], 'de_dust2');
ok(kicked.length === 3 && kicked[2][0] === S(7) && /FACEIT/.test(kicked[2][1]), 'whitelist OFF + FACEIT ban → зөвхөн ban-тайг kick');

// 6. SteamID-гүй тоглогч (status_json SteamID өгөөгүй) → kick хийхгүй (MatchZy холбогдох үед шалгана)
clock += 40e3; await ac.apply({ whitelist: true, faceit: false, steamIds: [S(1)], blocked: [], version: 'v5' }, [{ steamId: null, name: 'x', bot: false }], 'de_dust2');
ok(kicked.length === 3, 'SteamID-гүй мөрийг kick хийхгүй (зохиохгүй)');

// 7. Kick алдаа → log, шидэхгүй; хүчингүй хариу → юу ч хийхгүй
const ac2 = createAccess({ cs2Dir: '', send: async () => {}, kick: async () => { throw new Error('Тоглогч серверт олдсонгүй'); }, log: (m) => logs.push(m), now: () => clock });
await ac2.apply({ whitelist: true, steamIds: [S(1)], blocked: [], version: 'x1' }, [P(3)], 'm');
ok(logs.some(l => /CS2_DIR тохируулаагүй/.test(l)) && logs.some(l => /⚠ Хандалтын kick амжилтгүй/.test(l)), 'CS2_DIR-гүй / kick алдаа → анхааруулга, унахгүй');
await ac2.apply(null, [P(3)], 'm'); await ac2.apply({ whitelist: true }, [P(3)], 'm');
ok(true, 'хүчингүй access хариу → алгасна');

// 8. Сайт: FACEIT ban задлал
const T = Date.parse('2026-12-06T00:00:00Z');
ok(activeCheatBan([{ type: 'cheating', reason: 'Anti-cheat detection', starts_at: '2026-01-01T00:00:00Z', ends_at: null }], T).banned, 'хугацаагүй cheat ban → блок');
ok(activeCheatBan([{ type: 'cheating', reason: 'cheat', ends_at: '2027-01-01T00:00:00Z' }], T).banned, 'дуусаагүй cheat ban → блок');
ok(!activeCheatBan([{ type: 'cheating', reason: 'cheat', ends_at: '2026-06-01T00:00:00Z' }], T).banned, 'дууссан cheat ban → блоклохгүй');
ok(!activeCheatBan([{ type: 'toxicity', reason: 'Verbal abuse', ends_at: null }, { type: 'leaver', reason: 'Match abandon' }], T).banned, 'toxicity/leaver ban → блоклохгүй');
ok(!activeCheatBan(null, T).banned && !activeCheatBan([{}], T).banned, 'хоосон/хачин хариу → блоклохгүй');
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
