// Windows PowerShell 5.1 нь BOM-гүй UTF-8 файлыг ANSI гэж уншдаг → Монгол текст эвдэрч скрипт задрахгүй.
// ASCII бус тэмдэгттэй бүх .ps1 файл UTF-8 BOM-той байх ёстой.   node tests/server/ps1-bom.mjs
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.name === 'node_modules' || e.name.startsWith('.') ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.ps1') ? [path.join(d, e.name)] : []);
let bad = 0, n = 0;
for (const f of walk(ROOT)) {
  const b = fs.readFileSync(f); n++;
  const bom = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf, nonAscii = b.some(x => x > 0x7f);
  if (nonAscii && !bom) { bad++; console.log('FAIL BOM алга: ' + path.relative(ROOT, f)); }
}
console.log(`${n} .ps1 шалгав — ${bad ? bad + ' алдаатай' : 'бүгд OK'}`);
process.exit(bad ? 1 : 0);
