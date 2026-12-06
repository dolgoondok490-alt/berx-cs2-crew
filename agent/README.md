# BERX ARENA — CS2 сервер холбох заавар

```
Найзууд (CS2) ──UDP 27015──▶  ТАНЫ КОМПЬЮТЕР: CS2 Dedicated Server (+ Metamod, CounterStrikeSharp, MatchZy)
                                         ▲ RCON (зөвхөн 127.0.0.1)
                                         │
                                   BERX Agent (node)  ──HTTPS (гадагш)──▶  berx-cs2-crew.vercel.app  ⇄  Supabase
```

* CS2 сервер **Vercel дээр биш**, таны Windows компьютер дээр ажиллана.
* Agent зөвхөн сайт руу **гадагш** холбогдоно: сайтад зориулж порт нээх хэрэггүй.
* RCON нууц үг зөвхөн таны компьютерт (agent/.env, server.cfg) байна. GitHub, Vercel, браузерт хэзээ ч очихгүй.
* Сайтаас ирсэн команд бүрийг backend (admin эсэх + allowlist) болон agent (дахин allowlist) хоёулаа шалгана.
* Agent ажиллахгүй үед сайт **Offline / Not configured** гэж харуулна. Хуурамч мэдээлэл харуулахгүй.

---

## 1. Supabase — хүснэгт нэмэх (1 удаа)
Supabase → SQL Editor → `supabase/003_server.sql`-ийн агуулгыг хуулаад **Run**.

## 2. Vercel — нууц түлхүүр нэмэх (1 удаа)
Vercel → Project → Settings → Environment Variables:

| Нэр | Утга |
|---|---|
| `SERVER_AGENT_SECRET` | 24+ тэмдэгттэй санамсаргүй текст. Жишээ үүсгэх: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `SERVER_PASSWORD` | (заавал биш) серверийн `sv_password`. Зөвхөн нэвтэрсэн гишүүдэд connect команд дотор очно |

Дараа нь **Deployments → Redeploy**.

## 3. CS2 сервер суулгах (Windows 10/11)
1. Хатуу дискэнд **~40GB** сул зай байгаа эсэхийг шалга.
2. Энэ repo-г татаж аваад (GitHub → Code → Download ZIP) задла.
3. **PowerShell → Run as Administrator**:
   ```powershell
   cd <repo>\agent\windows
   Set-ExecutionPolicy -Scope Process Bypass
   .\install-cs2.ps1 -Dir C:\cs2-server -ServerPassword "найзууддаа_өгөх_нууц_үг"
   ```
   Скрипт SteamCMD, CS2 сервер, Metamod:Source 2.x, CounterStrikeSharp, MatchZy-г татаж суулгаад `server.cfg`, firewall-ийг тохируулна.
   Төгсгөлд нь **RCON_PASSWORD** хэвлэнэ. Түүнийг 5-р алхамд ашиглана.
   Plugin татагдаагүй бол улаан мөрөнд гарсан холбоосоос zip-ийг татаад `C:\cs2-server\game\csgo` руу задла.
4. *(Зөвлөмж)* https://steamcommunity.com/dev/managegameservers (App ID **730**) дээр GSLT token аваад `start-cs2.bat`-ийн `GSLT=`-д оруул.
5. **Router-т port forward:** UDP + TCP **27015** → таны компьютерийн дотоод IP (жишээ 192.168.1.10). Гадаад IP-гаа https://api.ipify.org -оос хар.
   > Зарим интернэт (CGNAT) гаднаас порт нээх боломжгүй байдаг. Тэгвэл ISP-ээсээ "public IP" хүс, эсвэл Tailscale/ZeroTier ашигла.
6. `start-cs2.bat`-ийг ажиллуул. Серверийн консолд шалга:
   * `meta list` → Metamod + CounterStrikeSharp харагдана
   * `css_plugins list` → **MatchZy** харагдана

> ⚠️ CS2 шинэчлэгдэх бүрт: серверээ хаагаад `install-cs2.ps1`-г дахин ажиллуул (CS2-г шинэчилж, gameinfo.gi-г дахин засна).

## 4. Node.js суулгах
https://nodejs.org → **LTS** (18 эсвэл түүнээс дээш). `npm install` хэрэггүй.

## 5. Agent тохируулах
`agent\.env.example`-г `agent\.env` болгож хуулаад бөглө:

```
BERX_URL=https://berx-cs2-crew.vercel.app
SERVER_AGENT_SECRET=<Vercel дээрхтэй ЯГ ижил>
RCON_PASSWORD=<install-cs2.ps1-ийн хэвлэсэн>
PUBLIC_ADDRESS=<гадаад IP>:27015
CS2_DIR=C:\cs2-server
```

## 6. Agent асаах
`agent\windows\start-agent.bat`. Зөв ажиллавал:
```
✓ RCON холбогдлоо 127.0.0.1:27015
✓ MatchZy event сонсож байна: 127.0.0.1:27050
```
Сайтын **SERVER** цэс → **Online**, map, тоглогчид харагдана.

---

## Юу хэрхэн ажилладаг вэ
| Сайт дээрх үйлдэл | Сервер дээр |
|---|---|
| Map vote → Admin "Серверт тавих" | `changelevel de_xxx` |
| Mode | Competitive `game_type 0; game_mode 1` · Wingman `game_mode 2` · 1v1 · Practice (cheats, infinite ammo, buy anywhere) |
| Round time / Max rounds / Start money / Freeze time / FF / Overtime | `mp_*` cvar |
| Knife round | `matchzy_knife_enabled_default` (MatchZy) |
| Bots | `bot_add_ct`, `bot_add_t`, `bot_kick` |
| Warmup / Match start / restart / stop | `mp_warmup_*`, `css_start` (MatchZy), `mp_restartgame 1`, `css_restart` |
| Kick | `kickid <userid>` (SteamID64-өөр олно) |
| CT/T баг → "Серверт хэрэгжүүлэх" | `game\csgo\berx_match.json` бичээд `matchzy_loadmatch`. MatchZy тоглогчийг SteamID64-өөр нь зөв багт оруулна, жагсаалтад байхгүй хүнийг оруулахгүй |
| Оноо, Live/Finished | MatchZy event-ээс (`going_live`, `round_end`, `map_result`) |

## Map pool (7): Mirage, Dust II, Inferno, Nuke, Ancient, Anubis, Cache
* Cache 2026 оны 4-р сарын 28-нд CS2-т албан ёсоор (`de_cache`) нэмэгдсэн тул Workshop хэрэггүй. Сервер тэрнээс хойш **шинэчлэгдсэн** байх ёстой (`install-cs2.ps1` дахин ажиллуулах эсвэл SteamCMD `app_update 730 validate`).
* Agent map бүр серверт суусан эсэхийг шалгана: `CS2_DIR\game\csgo\maps\<map>.vpk` (CS2_DIR тохируулсан бол), эсвэл RCON `maps *`. Суугаагүй map сайт дээр **«Серверт алга»** гэж харагдаж, admin «Серверт тавих» товч идэвхгүй болно.
* `CS2_DIR` нь `game\csgo` хавтсыг агуулсан зам. SteamCMD-ээр суулгасан бол: `C:\cs2-server\steamcmd\steamapps\common\Counter-Strike Global Offensive`.
* (Заавал биш) Суугаагүй map-ыг Workshop-оос ачаалах: `agent\.env`-д `WORKSHOP_CACHE=<id>` → `host_workshop_map <id>`.

## Workshop map + AIM 1V1 (agent v1.3.0)

Агент хавтсанд эдгээр 3 файл **хамт** байна: `berx-agent.js`, `arena-modes.js`, `workshop-maps.json`
(`agent\.env`, `agent\.env.skins`-д хүрэхгүй). Шинэ тохиргоо шаардахгүй — `CS2_DIR` аль хэдийн тохируулсан байх ёстой
(Workshop татагдсан эсэхийг `...\steamapps\workshop\content\730\<id>`-ээс шалгана).

* **AIM / 1V1** табаас admin: map (Aim_map1v1cfg, Workshop 3418431100), 1v1/2v2, AK-47/M4A4/M4A1-S/AWP, First to 10/13/16/30/60 → «AIM эхлүүлэх».
* Agent: одоогийн convar-уудыг `agent\.berx-arena-state.json`-д хадгална (нууц мэдээлэлгүй) → MatchZy `css_restart` +
  `matchzy_autostart_mode 0` (унтуулна) → `host_workshop_map <allowlist ID>` → сервер map-аа мэдээлсний дараа AIM тохиргоо
  (bot kick, team balance off, freezetime 0, `mp_maxrounds 2N-1` + clinch, зэвсэг, `mp_match_end_restart 1`) → буцааж уншиж шалгана.
* Сайтын төлөв: **Хүсэлт → Татаж байна → Ачаалж байна → Тохируулж байна → Бэлэн** / **Алдаа**. "Бэлэн" нь зөвхөн сервер
  тухайн map-ыг status-аар мэдээлж, тохиргоо батлагдсаны дараа гарна. Татах 15 мин, ачаалах 3 мин-ээс хэтэрвэл Алдаа.
* **AIM тохиргоо (v1.3.1):** freezetime 0, round хооронд 1с (`mp_round_restart_delay 1`), bot 0, team balance/limit OFF, buy menu байхгүй
  (buytime 0, мөнгө 0), round бүр сонгосон зэвсэг + бүтэн сум (`mp_equipment_reset_rounds 1`), 100 HP, kevlar+helmet. Бүгдийг серверээс
  буцааж уншиж (readback) баталгаажуулна; заавал таарах утга таарахгүй бол «Бэлэн» биш **Алдаа** харуулна.
* **First to 10 / 13 / 16 / 30 / 60:** `mp_winlimit N` — аль нэг баг N round хожиход дуусна (draw round тооцогдохгүй, 59:59 үед дуусахгүй,
  60:59 → 60 оноотой баг ялна), тал солихгүй, overtime байхгүй. Сервер `mp_winlimit`-ийг хүлээж авахгүй бол автоматаар `mp_maxrounds 2N-1` +
  clinch (анхааруулгатай). Оноо, ялагчийг CS2 server log-оос (`logaddress_add_http` → зөвхөн 127.0.0.1-ийн agent) уншиж сайтад харуулна.
* **Дахин тоглох** — тохиргоог (хэмжээ/зэвсэг/round) дахин хэрэгжүүлж `mp_restartgame 1` → оноо 0:0. Тоглолт дуусахад 30с үр дүн харуулаад ижил map дээр дахин эхэлнэ.
* **Runtime map нэр:** Workshop map-ын серверт гарах нэр нь Workshop гарчгаас өөр байж болно (Aim_map1v1cfg → `aim_map1v1cfg`; хуучин aim_map → `aim_map_d`).
  Workshop-ын `.vpk` файл `<id>_dir.vpk` / `<id>_000.vpk` гэж нэрлэгддэг тул нэрийг map багцын дотроос (`maps/<нэр>.vpk`) шалгаж
  `workshop-maps.json`-ийн `mapNames`-д бичнэ.
* **Map-ын өөрийн тохиргоо (v1.3.2):** зарим Workshop map (жишээ нь Aim_map1v1cfg) `point_servercommand`-оор map ачаалах / `mp_restartgame` /
  round бүрт `sv_cheats 1`, AK/Deagle, `mp_maxrounds 200`, `mp_timelimit 60`, `mp_round_restart_delay 1.5` тавьдаг. CS2-д үүнийг хориглох
  `sv_allow_point_servercommand` байхгүй тул agent `Round_Start`/`Match_Start` log мөр бүрээс ~0.3с дараа AIM тохиргоог оноо тэглэхгүйгээр
  дахин тогтооно (`ARENA_GUARD_MS`, анхдагч 300), 1.5с-д буцааж уншиж шалгана (`ARENA_GUARD_CHECK_MS`). Competitive руу буцахад map-ын
  өөрчилсөн convar-ууд (`game_alias custom` → `game_type`/`game_mode`, `mp_timelimit`, `bot_dont_shoot` г.м.) мөн сэргээгдэнэ.
* **Skin:** WeaponPaints skin-ийг тоглогчийн **тухайн үеийн багийн** (T/CT) loadout-оос авдаг. AIM-д хоёр багт ижил зэвсэг өгдөг тул зэвсгийн
  skin-ээ T ба CT хоёуланд нь сонгоно — сайтын AIM хэсэг таны тухайн зэвсгийн T/CT skin байгаа эсэхийг харуулна.
* **AIM дуусгах** (эсвэл Competitive map «Серверт тавих», горим солих) — хадгалсан convar-ууд + MatchZy-ийн анхны
  `matchzy_autostart_mode` (`cfg\MatchZy\config.cfg`-оос уншина) сэргээгдээд competitive map руу шилжинэ.
* AIM үед MatchZy-г сэрээх командууд (баг түгжих, match start/stop, knife, bot нэмэх) сайт болон agent дээр хоёуланд нь хориотой.
* Skin Inventory: WeaponPaints / MariaDB-д хүрэхгүй. Сонгосон skin, хутга, бээлий, agent Workshop map дээр ч ажиллана
  (зэвсэг бүрийн skin T/CT loadout-аас — жишээ нь T багт M4 өгвөл таны T loadout-ийн M4 skin).

**Шинэ Workshop map нэмэх:** `agent/workshop-maps.json`-д нэг мөр (`id`, `category: aim|competitive`, `workshopId`,
`mapName` = map-ын дотоод нэр, `image` = Steam Workshop-ын жинхэнэ screenshot URL) → push/deploy → серверийн agent хавтсанд
шинэ `workshop-maps.json`-ыг хуулж agent-ийг дахин асаана. Сайт ба agent хоёулаа энэ allowlist-ээр шалгадаг.

## Алдаа засах
* **"SERVER_AGENT_SECRET Vercel дээрхтэй таарахгүй"**: хоёр газар ижил эсэхийг шалгаад Vercel-ээ Redeploy хий.
* **"RCON холбогдсонгүй"**: сервер `-usercon`-той асаагүй, эсвэл `rcon_password` agent/.env-тэй таарахгүй байна.
* **Тоглогчийн SteamID харагдахгүй / kick ажиллахгүй**: `DEBUG=1` болгоод agent-ийг асаа. `status_json keys:` мөрийг хуулж Claude-д үзүүл (CS2 update-ээр формат өөрчлөгдөж болно).
* **Knife / баг түгжих / css_start ажиллахгүй**: MatchZy суугаагүй байна (`css_plugins list`).
* **Найзууд холбогдож чадахгүй**: port forward 27015 UDP, Windows Firewall, GSLT token-оо шалга.

## Тоглолтын түүх / Match History (agent v1.4.0)

Агент хавтсанд **5 файл** хамт байна: `berx-agent.js`, `arena-modes.js`, `workshop-maps.json`, **`match-recorder.js`**, **`match-history.js`**
(`agent\.env`, `agent\.env.skins`-д хүрэхгүй, шинэ тохиргоо заавал биш).

* **Competitive 5v5** — MatchZy-ийн өөрийн event (`going_live` → `round_end` → `map_result`). Agent аль хэдийн
  `matchzy_remote_log_url`-ийг `127.0.0.1:<EVENTS_PORT>/matchzy` (нууц header-тэй) болгож тохируулдаг — шинэ plugin хэрэггүй.
  Статистик (kill/death/assist/HS/damage/MVP)-ийг MatchZy өөрөө тоолно. Warmup/knife round тоологдохгүй.
* **AIM 1v1 / 2v2** — CS2 server log (AIM-д agent аль хэдийн `logaddress_add_http` хийдэг). ADR-д зориулж AIM-ийн үед
  `mp_logdetail 3` (зөвхөн log-ийн тохиргоо) тавьж, AIM-аас гарахад өмнөх утгыг сэргээнэ. MVP log-д байхгүй тул бүртгэхгүй.
* Дүн `agent\.berx-matches.json`-д хадгалагдаж (сүлжээ/сайт тасалдвал дараалалд), `POST /api/server/agent/matches`-ээр
  (Bearer `SERVER_AGENT_SECRET`) илгээгдэнэ: 5с → 5 мин backoff, agent restart-ын дараа үргэлжилнэ.
* Заавал биш тохиргоо: `MATCH_HISTORY=0` (бүрэн унтраах), `MATCH_DAMAGE_LOG=0` (AIM-д `mp_logdetail` хөндөхгүй, ADR-гүй),
  `SERVER_ID=main`.
* Суулгах, нөөцлөх, буцаах: `docs/match-history-install.md`.

## BERX Ranked & BRP (agent v1.5.0)
* Ranked/Casual-ийн төрөл, roster (SteamID64), дүрэм, BERX Guard-ийн төлөв тоглолт эхлэхэд (MatchZy `going_live` / CS2 `Match_Start`) түгжигдэж, тоглолтын дүнтэй хамт сайт руу явна. BRP-ийг зөвхөн сайт тооцоолно.
* Анхдагч: Casual. Хуучин (1.4.0) agent-ийн бүх тоглолт Casual.
* Ranked AIM нь BERX Guard (`plugins/BerxGuard`) ажиллаж байхад л эхэлнэ; agent өөрөө `css_berx_guard_status/on/off`-оор шалгана. Casual AIM Guard-гүй хэвийн.
* Шинэчлэх, буцаах, Guard суулгах, flag идэвхжүүлэх: `docs/RANKING.md`.

## v1.5.4 — Серверийн хандалт: whitelist + FACEIT cheat-ban
* Сайтын **Admin Server Control → 🛡 Серверийн хандалт**:
  * **Зөвхөн бүртгэлтэй тоглогч** — ON үед agent `cfg/MatchZy/whitelist.cfg`-г BERX сайтад Steam-ээ холбосон гишүүдийн SteamID64-ээр (атомаар) бичиж `matchzy_whitelist_enabled_default true` тавина. MatchZy тоглогч холбогдох бүрт файлыг уншиж, жагсаалтад байхгүйг гаргана. Аль хэдийн серверт байгаа бүртгэлгүй тоглогчийг agent чатад шалтгааныг бичээд kick хийнэ. Шинэ гишүүн бүртгүүлбэл ~10–15 секундэд жагсаалтад орно.
  * **FACEIT cheat-ban шүүлтүүр** — сайт FACEIT Data API-аар (`FACEIT_API_KEY`) гишүүн бүрийн идэвхтэй ban-ыг 6 цаг тутам шалгана; **cheat**-ийн идэвхтэй ban-тайг whitelist-ээс хасаж, whitelist OFF үед ч серверээс гаргана. Toxicity/leaver ban, FACEIT данс байхгүй, API алдаа → блоклохгүй.
* Анхны `whitelist.cfg` нэг удаа `whitelist.cfg.berx-original` болж хадгалагдана. Хоосон жагсаалтаар whitelist асаахгүй. MatchZy тохиргоо дахин ачаалагдвал 60 секунд тутам дахин тавина.
* Шинэ файл `access.js`. DB migration хэрэггүй (тохиргоо `server_state.id='access'`). Шинэчлэх: `windows\update-agent-1.5.4.ps1`.

## v1.5.3 — Kick засвар (`userid тодорхойгүй`)
* Жинхэнэ CS2-ийн `status_json` тоглогчийн SteamID өгдөг ч userid өгөхгүй → kick бүтэлгүйтдэг байсан. Одоо userid дутуу бол энгийн `status`-ийн мөрөөс (`userid … 'Нэр'`) нэрээр **яг ганц** таарсан үед `kickid <userid>`. Ижил нэртэй хоёр тоглогч байвал буруу хүнийг kick хийхгүй, тодорхой алдаа буцаана. Хуучирсан кэшийг kick-ийн өмнө дахин уншина.
* `status_json`-ийн тоглогчийн талбаруудын **нэрс** (утга биш) нэг удаа log-д: `ℹ status_json тоглогчийн талбарууд: …` — CS2-ийн бодит бүтцийг шалгахад.
* Шинэ файл `status.js`. Шинэчлэх: `windows\update-agent-1.5.3.ps1`.

## v1.5.2 — Ranked roster түгжээний засвар (BRP "roster_size · 0v0")
* Асуудал: Ranked тоглолтын roster-ийг зөвхөн RCON `status_json`-оос авч, тоглолт эхлэх агшинд түгждэг байсан. Жинхэнэ CS2 сервер дээр SteamID ирээгүй (мөн AIM-д map ачаалсны дараа тоглогчид дахин холбогдоогүй) тул roster **0v0** түгжигдэж, сайт бүх тоглолтыг `roster_size` гэж BRP-гүй болгосон.
* Одоо: эхлэх агшинд roster бүрэн биш бол түгжээ **pending**. Хоёр баг яг бүрэн болох (Competitive 5v5, AIM 1v1/2v2) анхны агшинд нэг удаа түгжинэ — эх сурвалж: `status_json`, AIM-д CS2 log-ийн SteamID/баг (`[U:1:…]`), Competitive-д MatchZy `round_end`-ийн багийн жагсаалт. Түгжигдсэний дараа өөрчлөгдөхгүй (хожуу орсон тоглогч → сайт `extra_player` шалгалт).
* Тоглолт дуустал бүрэн бүрдээгүй бол BRP олгохгүй (зохиохгүй), log-д `⚠ Ranked roster бүрэн бүрдээгүй` гэж бичнэ. Log: `🔒 Ranked roster түгжигдлээ: 5v5 (matchzy)`.
* Сайт, BRP томъёо, DB өөрчлөгдөөгүй. Шинэчлэх: `windows\update-agent-1.5.2.ps1` (зөвхөн agent дахин асна, CS2 сервер ажилласаар).

## v1.5.1 — Ranked AIM / BERX Guard илрүүлэлтийн засвар
* **RCON** (`rcon.js`): бүх хүсэлт дараалан (давхцахгүй); Guard-ийн уншилт `echo BERX_RCON_END_<id>` маркераар хариуны төгсгөлийг найдвартай тогтооно; хоосон хариу / timeout / тасарсан холболт / эвдэрсэн пакетыг ялгана; TCP keepalive.
* **BERX Guard** (`guard.js`): v1.0.0-ийн хариуг өмнө/хойно console мөр, `\r\n`, ANSI-тай ч зөв уншина. Ангилал: `ok | degraded | not_installed | empty | timeout | rcon_down | invalid`. Хязгаартай дахин оролдлого (3), timeout үед RCON-ыг дахин холбоно (map татаж/ачаалж байхад биш).
* Ranked AIM зөвхөн `ok` + асаалт + дахин уншиж `enforcing=1` + `cheats=0` батлагдсан үед. Map ачаалагдсаны дараа тоглолт эхлэхээс өмнө, мөн 15с тутам дахин шалгана; унтарсан бол дахин асаана; баталгаажихгүй бол тоглолт BRP авахгүй (lock-д тэмдэглэнэ).
* Casual / Competitive / Practice руу шилжихэд Guard-ийг (кэшээс үл хамааран) унтраана. Ranked AIM-аас гадуур асаалттай үлдсэн бол дараагийн шалгалтаар унтраана.
* Командын татгалзал (жишээ нь Guard баталгаажаагүй) `⚠ Команд амжилтгүй` гэж бичигдэнэ — launcher "Agent Error / SERVER OFFLINE" гэж харуулахгүй. RCON удааширсан үед ч heartbeat тасрахгүй.
* Оношилгоо (зөвхөн уншина): `node tools/guard-diagnose.js 5`

## v1.5.5 — Pause засвар, Friendly fire, AIM раундын хязгаар, Deagle only
* **«Зогсоох» = PAUSE** (`css_forcepause`). Pause үед «Эхлүүлэх» = үргэлжлүүлэх (`css_forceunpause`) — оноо, round хэвээр. Өмнө нь `css_restart` илгээж тоглолтыг дахин эхлүүлдэг байсан.
* **Friendly fire**: сайтын сонголтыг agent санана (`.berx-arena-state.json` → `ff`). MatchZy `live.cfg` / gamemode cfg / map солих үед дахин 1 болгодог тул `going_live`, `round_start`, AIM `Round_Start`, 30с тутмын тохиргоо уншилтад дахин тавина.
* **AIM First to N**: CS2 `mp_winlimit`-ээр тоглолт дуусгадаггүй (серверт: First to 30 → 60+ round). Одоо `mp_maxrounds 2N-1` + `mp_match_can_clinch 1` (босго = N). Draw round бүрт maxrounds +1 (эрт дуусахгүй); тэр үед N-д хүрмэгц agent чатад зарлаад warmup руу оруулж дуусгана.
* **Deagle only** зэвсэг: primary хоосон, CT/T хоёуланд `weapon_deagle`. DB: `supabase/010_deagle.sql` (aim_weapon CHECK-д `deagle`).
* Өөрчлөгдсөн файл: `berx-agent.js`, `arena-modes.js`. Шинэчлэх: `windows\update-agent-1.5.5.ps1`.

## v1.7.0 — Тоглолтын demo (GOTV) сайт руу

* MatchZy map дуусахад demo zip-ийг `matchzy_demo_upload_url` (зөвхөн `127.0.0.1`, санамсаргүй token-той) руу илгээнэ → agent `demos-queue/`-д хадгалаад Supabase Storage (`berx-demos`, private) руу хуулна. Амжилтгүй бол 30с / 2мин / 10мин-д дахин оролдоно.
* 50MB-аас том demo хүлээж авахгүй. Сайт 800MB / 40 файлаас хэтрэхэд хамгийн хуучныг устгана.
* `server.cfg`-д `tv_enable 1` байх ёстой (админ самбар 0 үед анхааруулна).
* AIM: 20 round сонголт нэмэгдэв. Шинэчлэх: `windows\update-agent-1.7.0.ps1` (өмнө нь Supabase-д `012_demos.sql`).

## v1.6.0 — BERX TOURNAMENT (BO1 / BO3 / BO5 цуврал)
* Шинэ файл `series-runner.js`. Сайт дээр баг хуваагдаж, ахлагчид map veto хийсний дараа admin «Серверт ачаалах» → agent map бүрийг MatchZy match config-оор (`berx_series.json`, num_maps 1) ачаална.
* Зөвхөн хоёр багийн (болон spectator) SteamID64 config-д → MatchZy бусдыг серверт оруулахгүй. Хоцорсон багийн гишүүн араас нь орж болно.
* Тал: 1-р map ба decider = knife round; дундах map-д баг өмнөх map-ын эхэлсэн талаа солино (going_live-ийн дараах эхний round-оос тодорхойлно).
* map_result бүрт дүнг сайт руу (heartbeat `series`) илгээж, `SERIES_NEXT_MAP_MS` (15с)-ийн дараа дараагийн map-ыг автоматаар ачаална. BO1: 1, BO3: 2, BO5: 3 хожил → чатад зарлаад `SERIES_END_KICK_MS` (20с)-ийн дараа тоглогчдыг серверээс гаргана.
* Voice: warmup = бүгд бие биенээ сонсоно (`sv_alltalk 1` ...), going_live / round_start = зөвхөн багийнхан.
* Map бүр тоглолтын түүхэд өмнөх шигээ (BRP-тэй) бичигдэнэ; цувралын түүх `berx_series` (DB: `supabase/011_series.sql`).
* Төлөв `.berx-series-state.json` (agent restart-д тэсвэртэй). Шинэчлэх: `windows\update-agent-1.6.0.ps1`.
