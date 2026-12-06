/* SERVER — BERX ARENA (CS2 private dedicated server) */
(function () {
  'use strict';
  const U = window.BerxUI, A = window.BerxAPI, S = window.BerxStore;
  const { icon, esc, Avatar, CardHead } = U;
  const ui = () => (window.BerxApp.ui.server ||= { data: null, loading: false, error: null, busy: {}, form: {}, tab: null, aim: { size: 1, weapon: 'ak47', rounds: 10, ranked: false }, aimTouched: false });
  const FIRST10 = 'First to 10 тоглолт BRP-д нөлөөлөхгүй.';
  // Ranked/Casual сонгогч — боломжгүй бол яагаад гэдгийг Монголоор (сервер дахин шалгана)
  function typeSeg(cur, action, disabledWhy) {
    const btn = (v, l) => `<button class="${cur === v ? 'on' : ''}" data-action="${action}" data-v="${v}" ${v === 'ranked' && disabledWhy ? `disabled title="${esc(disabledWhy)}"` : ''}>${l}</button>`;
    return `<div class="seg sm rk-type">${btn('casual', 'Энгийн тоглолт')}${btn('ranked', '🏅 Чансаатай тоглолт')}</div>`;
  }
  const typeChip = (ranked) => `<span class="mh-type ${ranked ? 'ranked' : 'casual'}">${ranked ? 'RANKED' : 'CASUAL'}</span>`;
  const PHASE = { warmup: ['Warmup', 'warn'], live: ['LIVE', 'win'], finished: ['Finished', ''], practice: ['Practice', 'accent'], unknown: ['—', ''] };
  const MODE = { competitive: 'Competitive 5v5', wingman: 'Wingman 2v2', '1v1': '1v1', practice: 'Practice' };
  const WS_PHASE = { requested: ['Хүсэлт илгээгдлээ', 'warn', 0], downloading: ['Workshop-оос татаж байна', 'warn', 1], loading: ['Map ачаалж байна', 'warn', 2],
    configuring: ['AIM тохиргоо хэрэгжүүлж байна', 'warn', 3], ready: ['Бэлэн', 'win', 4], error: ['Алдаа', 'loss', -1] };
  const WEAPON_LABELS = { ak47: 'AK-47', m4a4: 'M4A4', m4a1s: 'M4A1-S', awp: 'AWP', deagle: 'Deagle only' };
  const wsList = (d) => (d && d.catalog && d.catalog.workshop) || [];
  // Серверийн map нэр workshop catalog-ийн аль map вэ ("aim_map", "workshop/3469339086/aim_map")
  const wsOf = (d, name) => { if (!name) return null; const n = String(name).toLowerCase().replace(/\\/g, '/'); return wsList(d).find(m => (m.mapNames || [m.mapName]).some(x => n === x || n.endsWith('/' + x)) || n.includes('/' + m.workshopId + '/')) || null; };
  const aimLabel = (a) => a ? `AIM ${a.size}v${a.size} · ${WEAPON_LABELS[a.weapon] || a.weapon} · First to ${a.rounds}` : '';

  async function fetchState() {
    const u = ui();
    if (!A.isLive()) { u.data = { configured: false, online: false, demo: true }; return; }
    u.loading = true;
    try {
      const r = await fetch('api/server/state', { credentials: 'same-origin', cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      u.data = j; u.error = null;
    } catch (e) { u.error = e.message; }
    finally { u.loading = false; }
    if (window.BerxApp.route === 'server') window.BerxApp.render();
  }

  async function act(type, payload, okMsg) {
    if (!A.isLive()) return window.BerxApp.toast('Preview (demo) горимд сервер холбогдохгүй', 'ℹ️');
    try {
      const r = await fetch('api/action', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, payload }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      if (okMsg) window.BerxApp.toast(okMsg, '✅');
    } catch (e) { window.BerxApp.toast(e.message, '⚠️'); }
    fetchState();
  }
  const cmd = (type, args, label) => act('server.cmd', { type, args }, `${label || type} — серверт илгээгдлээ (дараалалд)`);

  // "de_cache", "workshop/123/de_cache" → "cache"
  const mapIdOf = (name) => name ? String(name).split('/').pop().replace(/^(de|cs)_/, '') : null;

  // Серверийн горим (admin шийднэ): Хаалттай / Энгийн тоглолт / Тэмцээн
  const SMODE = { closed: ['🔒 Хаалттай', 'loss'], casual: ['Энгийн тоглолт', 'win'], tournament: ['🏆 Тэмцээн', 'accent'] };
  const modeChip = (d) => { const m = d.serverMode && SMODE[d.serverMode.mode]; return m ? `<span class="chip ${m[1]}">${m[0]}</span>` : ''; };
  function modeCard(d) {
    const a = d.access; if (!a) return '';
    const opt = (k, title, sub) => `<button class="srv-mode ${a.mode === k ? 'on ' + k : ''}" data-action="srv-mode" data-v="${k}" aria-pressed="${a.mode === k}"><b>${title}</b><span>${sub}</span></button>`;
    return `<div class="card mt srv-mode-card">${CardHead('lock', 'Серверийн горим', '<span class="chip accent">ADMIN</span>')}
      <div class="srv-modes">
        ${opt('closed', '🔒 Хаалттай', 'Зөвхөн админ орно. Сервер асахад анхдагчаар.')}
        ${opt('casual', '🎮 Энгийн тоглолт', `Бүх бүртгэлтэй гишүүн (${a.registered} хүн Steam холбосон) чөлөөтэй орно.`)}
        ${opt('tournament', '🏆 Тэмцээн', 'Map veto дууссаны дараа зөвхөн BERX TOURNAMENT-ийн хоёр багийн гишүүд (+spectator) орно. Түүнээс өмнө зөвхөн админ.')}
      </div>
      <div class="dim" style="font-size:12px;margin-top:8px">Одоо серверт орж болох: <b>${a.allowed}</b> хүн. Жагсаалтад ороогүй хүн серверт байвал автоматаар гаргана (≈10–30 сек).${!a.adminsLinked ? ' <span class="loss">⚠ Админ Steam холбоогүй тул «Хаалттай» горимд whitelist ажиллахгүй.</span>' : ''}</div>
    </div>`;
  }
  function statusCard(d) {
    const s = d.server, me = A.me();
    if (d.demo) return `<div class="card srv-offline"><div class="srv-dot off"></div><div><div class="display" style="font-size:24px">NOT CONFIGURED</div><div class="muted">Энэ бол preview (demo). Бодит сервер зөвхөн Vercel дээрх сайтад холбогдоно.</div></div></div>`;
    if (!d.configured) return `<div class="card srv-offline"><div class="srv-dot off"></div><div><div class="display" style="font-size:24px">NOT CONFIGURED</div><div class="muted">Сервер холбогдоогүй байна. ${me && me.admin ? 'Vercel дээр <code>SERVER_AGENT_SECRET</code> тохируулаад таны компьютер дээр BERX Agent-ийг асаана (agent/README.md).' : 'Admin серверийг тохируулахыг хүлээнэ үү.'}</div></div></div>`;
    if (!d.online) return `<div class="card srv-offline"><div class="srv-dot off"></div><div><div class="display" style="font-size:24px">OFFLINE</div><div class="muted">${d.lastSeen ? 'Сүүлд ' + U.timeAgo(d.lastSeen) + ' холбогдсон.' : 'Agent хараахан холбогдоогүй байна.'} Сервер эсвэл BERX Agent асаалттай эсэхийг шалгана уу.</div></div></div>`;
    const ws = wsOf(d, s.map);
    const mp = ws ? { name: ws.name, img: ws.image } : s.map ? A.mapInfo(mapIdOf(s.map)) : null;
    const aim = d.arena && d.arena.aim;
    const [ph, phCls] = PHASE[s.phase] || PHASE.unknown;
    return `<div class="card srv-status" style="${mp && mp.img ? `--img:url(${mp.img})` : ''}">
      <div class="srv-status-bg"></div>
      <div class="srv-row">
        <div class="srv-dot on"></div>
        <div><div class="display" style="font-size:22px;color:var(--win)">ONLINE</div><div class="muted" style="font-size:12px">${esc(s.hostname || 'BERX ARENA')}${s.matchzy ? ' · MatchZy' : ''}</div></div>
        <span style="margin-left:auto" class="row" >${modeChip(d)}${s.phase && s.phase !== 'unknown' ? `<span class="chip ${phCls}">${ph}</span>` : ''}</span>
      </div>
      <div class="srv-grid">
        <div><div class="kpi-label">Map</div><div class="big-num" style="font-size:28px">${esc(mp ? mp.name : (s.map || '—'))}</div></div>
        <div><div class="kpi-label">Тоглогч</div><div class="big-num" style="font-size:28px">${s.playerCount ?? '—'}<span class="dim" style="font-size:18px">${s.maxPlayers ? ' / ' + s.maxPlayers : ''}</span></div>${s.bots ? `<div class="dim" style="font-size:11.5px">+${s.bots} bot</div>` : ''}</div>
        <div><div class="kpi-label">Горим</div><div style="font-weight:800;font-size:16px;margin-top:6px">${aim ? `<span class="accent">${esc(aimLabel(aim))}</span>` : esc(MODE[s.mode] || s.mode || '—')}</div>${ws ? '<div class="dim" style="font-size:11.5px">Steam Workshop map</div>' : ''}</div>
        <div class="srv-score">${s.score ? `<span class="ct">CT</span><b class="ct">${s.score.ct}</b><span class="dim">:</span><b class="t">${s.score.t}</b><span class="t">T</span>` : '<span class="dim">Оноо —</span>'}</div>
      </div>
      ${d.connect && d.serverMode && !d.serverMode.canJoin ? `<div class="row wrap mt" style="gap:10px"><button class="btn lg" disabled>🔒 ${esc(d.serverMode.why || 'Сервер хаалттай')}</button>
        <span class="dim" style="font-size:12.5px">${d.serverMode.mode === 'closed' ? 'Админ серверийг нээхийг хүлээнэ үү.' : /veto/.test(d.serverMode.why || '') ? 'Баг хуваагдаж, ахлагчид map сонгосны дараа багийн гишүүдэд холбогдох товч идэвхжинэ.' : 'Энэ тоглолтод зөвхөн тэмцээний хоёр багийн гишүүд орно.'}</span></div>`
      : d.connect ? `<div class="row wrap mt" style="gap:10px">
        <a class="btn primary lg" href="${esc(d.connect.steamUrl)}">${icon('game')} Серверт холбогдох</a>
        <button class="btn lg" data-action="srv-copy" data-text="${esc(d.connect.command)}">${icon('copy')} Connect команд хуулах</button>
        <code class="srv-code">connect ${esc(d.connect.address)}${d.connect.hasPassword ? '; password ••••••' : ''}</code>
      </div>` : '<div class="dim mt" style="font-size:12px">Холбогдох хаяг тохируулаагүй (agent-ийн PUBLIC_ADDRESS).</div>'}
    </div>`;
  }

  /* ---------- Workshop ачаалалтын явц (сервер өөрөө батлахаас өмнө "Бэлэн" гэж хэзээ ч харуулахгүй) ---------- */
  function workshopBanner(d) {
    const w = d.arena && d.arena.workshop; if (!w || w.phase === 'idle') return '';
    const m = wsList(d).find(x => x.id === w.id) || { name: w.id };
    const [label, cls, step] = WS_PHASE[w.phase] || ['—', '', 0];
    if (w.phase === 'ready' && !w.warning) return '';
    const steps = ['Татах', 'Ачаалах', 'Тохируулах', 'Бэлэн'];
    return `<div class="card mt ws-banner ${w.phase}">
      <div class="row" style="gap:12px;align-items:center">
        ${w.phase === 'error' ? '<span class="ws-ic loss">✖</span>' : w.phase === 'ready' ? '<span class="ws-ic win">✓</span>' : '<span class="ws-spin" aria-hidden="true"></span>'}
        <div style="min-width:0;flex:1"><b>${esc(m.name)}</b> <span class="chip ${cls}" style="height:20px;font-size:10.5px">${esc(label)}</span>
          <div class="dim" style="font-size:12px">Workshop ${esc(w.workshopId || '')}${w.since ? ' · ' + U.timeAgo(w.since) + ' эхэлсэн' : ''}${!d.online && w.phase !== 'error' ? ' · сервер map ачаалж байх үед түр хариу өгөхгүй байж болно' : ''}</div></div>
      </div>
      ${w.phase === 'error' ? `<div class="loss mt" style="font-size:12.5px">${esc(w.error || 'Тодорхойгүй алдаа')}</div>`
        : `<div class="ws-steps mt">${steps.map((t, i) => `<div class="ws-step ${step > i + 1 || (step === 4 && i === 3) ? 'done' : step === i + 1 || (step === 0 && i === 0) ? 'cur' : ''}"><i></i><span>${t}</span></div>`).join('')}</div>`}
      ${w.warning ? `<div class="note warn mt" style="font-size:12px">⚠️ ${esc(w.warning)}</div>` : ''}
    </div>`;
  }

  // Том табууд: BERX TOURNAMENT (5v5 цуврал) · AIM MAP (1v1/2v2 нэг цонх)
  function modeTabs(d) {
    const aim = d.arena && d.arena.aim, tab = curTab(d);
    return `<div class="srv-tabs srv-tabs-big" role="tablist">
      <button role="tab" class="${tab === 'competitive' ? 'on' : ''}" aria-selected="${tab === 'competitive'}" data-action="srv-tab" data-tab="competitive">${icon('trophy')} BERX TOURNAMENT${d.series && d.series.status === 'live' ? '<i class="srv-tab-live">●</i>' : ''}</button>
      <button role="tab" class="${tab === 'aim' ? 'on' : ''}" aria-selected="${tab === 'aim'}" data-action="srv-tab" data-tab="aim">${icon('target')} AIM MAP${aim ? '<i class="srv-tab-live">●</i>' : ''}</button>
    </div>`;
  }
  const curTab = (d) => ui().tab || (d.arena && d.arena.aim ? 'aim' : 'competitive');

  function aimSection(d) {
    const me = A.me(), admin = me && me.admin, online = d.online, ar = d.arena || null, aim = ar && ar.aim;
    const list = wsList(d).filter(m => m.category === 'aim');
    if (!list.length) return '<div class="dim" style="padding:14px 2px">AIM map тохируулаагүй байна.</div>';
    const agentOld = d.online && !ar;      // v1.3.0-аас өмнөх agent Workshop/AIM мэдээлэл илгээдэггүй
    const f = ui().aim;
    if (aim && !ui().aimTouched) { f.size = aim.size; f.weapon = aim.weapon; f.rounds = aim.rounds; f.ranked = !!aim.ranked; }
    const rav = (d.ranked && d.ranked.aim) || { ok: false, why: 'Чансааны мэдээлэл алга' };
    const rankWhy = +f.rounds === 10 ? FIRST10 : rav.ok ? null : rav.why;
    if (rankWhy && f.ranked) f.ranked = false;
    const seg = (k, vals, lbl) => `<div class="seg sm">${vals.map(v => `<button class="${String(f[k]) === String(v) ? 'on' : ''}" data-action="aim-set" data-k="${k}" data-v="${v}">${esc(lbl(v))}</button>`).join('')}</div>`;
    const w = ar && ar.workshop;
    return `
      ${aim ? `<div class="aim-live">
        <div style="flex:1;min-width:0"><div class="kpi-label">Идэвхтэй ${typeChip(aim.ranked)}</div><div class="display" style="font-size:20px">${esc(aimLabel(aim))}</div>
          <div class="dim" style="font-size:12px">${esc((list.find(m => m.id === aim.map) || { name: aim.map }).name)}${w && w.runtimeMap ? ` (${esc(w.runtimeMap)})` : ''}${w ? ' · ' + esc((WS_PHASE[w.phase] || [''])[0]) : ''}</div></div>
        ${d.server && d.server.score && !ar.result ? `<div class="aim-score"><span class="ct">CT</span><b class="ct">${d.server.score.ct}</b><span class="dim">:</span><b class="t">${d.server.score.t}</b><span class="t">T</span></div>` : ''}
      </div>
      ${ar.result ? `<div class="aim-result ${ar.result.winner === 'CT' ? 'ct' : 't'}">
        <div class="display" style="font-size:22px">🏆 ${ar.result.winner === 'CT' ? 'Counter-Terrorists' : 'Terrorists'} ялав</div>
        <div class="aim-final"><span class="ct">CT</span><b class="ct">${ar.result.ct}</b><span class="dim">:</span><b class="t">${ar.result.t}</b><span class="t">T</span></div>
        <div class="dim" style="font-size:12px">First to ${ar.result.rounds}${(ar.result.names[ar.result.winner] || []).length ? ' · ' + esc(ar.result.names[ar.result.winner].join(', ')) : ''}${ar.result.at ? ' · ' + U.timeAgo(ar.result.at) : ''} · «Дахин тоглох» дарахад 0:0-ээс эхэлнэ</div>
      </div>` : ''}
      ${d.aimSkins ? `<div class="note ${d.aimSkins.T && d.aimSkins.CT ? '' : 'warn'}" style="display:block;font-size:12px;margin-bottom:10px;overflow-wrap:anywhere">🎨 Таны ${esc(WEAPON_LABELS[d.aimSkins.weapon] || d.aimSkins.weapon)} skin: T ${d.aimSkins.T ? '✓' : '✗ default'} · CT ${d.aimSkins.CT ? '✓' : '✗ default'}${d.aimSkins.T && d.aimSkins.CT ? '' : ` — AIM-д хоёр багт ижил зэвсэг өгдөг ч WeaponPaints таны <b>тухайн үеийн багийн</b> loadout-ийг хэрэглэдэг. <a href="#skins">SKIN INVENTORY</a>-д ${!d.aimSkins.T && !d.aimSkins.CT ? 'T ба CT' : !d.aimSkins.T ? 'T' : 'CT'} багт мөн сонгоно уу.`}</div>` : ''}` : ''}
      <div class="ws-maps">${list.map(m => {
        const inst = ar && ar.installed ? ar.installed[m.id] : null, cur = aim && aim.map === m.id;
        const known = !ar || (ar.agentCatalog || []).includes(m.id);
        return `<div class="ws-map ${cur ? 'current' : ''}">
          <div class="ws-pic" style="${m.image ? `--img:url('${esc(m.image)}')` : ''}" role="img" aria-label="${esc(m.name)} screenshot (Steam Workshop)">
            <span class="ws-badge">WORKSHOP</span>${cur ? '<span class="srv-now">● ОДОО</span>' : ''}
            <span class="nm">${esc(m.name)}</span>
          </div>
          <div class="ws-meta">
            <div class="dim" style="font-size:12px">${m.author ? 'by ' + esc(m.author) + ' · ' : ''}${m.sizeMB ? m.sizeMB + ' MB · ' : ''}${m.teamSizes.map(n => n + 'v' + n).join(' / ')}</div>
            <div class="row wrap" style="gap:6px;margin-top:6px">
              ${inst === true ? '<span class="chip win" style="height:20px;font-size:10.5px">Серверт татагдсан</span>' : inst === false ? '<span class="chip warn" style="height:20px;font-size:10.5px">Анх ачаалахад татна</span>' : ''}
              ${!known ? '<span class="chip loss" style="height:20px;font-size:10.5px" title="agent\\workshop-maps.json-оо шинэчилнэ үү">Agent-д алга</span>' : ''}
              <a class="chip" style="height:20px;font-size:10.5px" href="${esc(m.source)}" target="_blank" rel="noopener noreferrer">Steam ${icon('ext')}</a>
            </div>
          </div>
        </div>`;
      }).join('')}</div>
      ${admin ? `<div class="aim-form">
        ${agentOld ? '<div class="note warn mb">⚠️ Серверийн BERX Agent хуучин байна — Workshop/AIM-д agent v1.3.0 хэрэгтэй (README).</div>' : ''}
        <div class="adm-row"><span>Багийн хэмжээ</span>${seg('size', (d.catalog && d.catalog.sizes) || [1, 2], v => v + 'v' + v)}</div>
        <div class="adm-row"><span>Зэвсэг</span>${seg('weapon', Object.keys((d.catalog && d.catalog.weapons) || WEAPON_LABELS), v => WEAPON_LABELS[v] || v)}</div>
        <div class="adm-row"><span>Round</span>${seg('rounds', (d.catalog && d.catalog.rounds) || [10, 13, 16, 20, 30, 60], v => 'First to ' + v)}</div>
        <div class="adm-row"><span>Тоглолтын төрөл</span>${typeSeg(f.ranked ? 'ranked' : 'casual', 'aim-type', rankWhy)}</div>
        ${rankWhy ? `<div class="dim rk-why" style="font-size:11.5px;margin:-2px 0 8px">🏅 ${esc(rankWhy)}</div>` : '<div class="dim rk-why" style="font-size:11.5px;margin:-2px 0 8px">🏅 Чансаатай: хожил +30 / хожигдол −30 BRP. Төрөл тоглолт эхлэхэд түгжигдэнэ.</div>'}
        <div class="dim" style="font-size:11.5px;margin:4px 0 10px">Bot байхгүй · team balance/limit OFF · freezetime 0 · round хооронд 1с · buy menu байхгүй · round бүр сонгосон зэвсэг, бүтэн сум, 100 HP, kevlar+helmet. Аль нэг баг N round хожиход дуусна (тал солихгүй, overtime байхгүй). MatchZy AIM-ийн үед унтаж, Competitive руу буцахад өмнөх тохиргоо сэргээгдэнэ.</div>
        <div class="row wrap" style="gap:8px">
          ${aim ? `<button class="btn primary" data-action="aim-rematch" ${online && w && ['ready', 'configuring', 'error'].includes(w.phase) ? '' : 'disabled'}>↻ Дахин тоглох (0:0) / тохиргоо хэрэгжүүлэх</button>`
            : `<button class="btn primary" data-action="aim-start" data-map="${esc(list[0].id)}" ${online && !agentOld ? '' : 'disabled'}>▶ AIM эхлүүлэх · ${esc(list[0].name)}</button>`}
          ${aim && w && w.phase === 'error' ? `<button class="btn" data-action="aim-start" data-map="${esc(aim.map)}" ${online ? '' : 'disabled'}>Map-ыг дахин ачаалах</button>` : ''}
        </div>
        ${aim ? `<div class="aim-back"><span>Competitive руу буцах:</span>
          <select class="input" id="aim-back-map" aria-label="Буцах map" style="height:36px;width:auto">${(d.maps || A.LAN_MAPS).map(id => `<option value="${id}">${esc(A.mapInfo(id).name)}</option>`).join('')}</select>
          <button class="btn danger" data-action="aim-stop" ${online ? '' : 'disabled'}>■ AIM дуусгах</button></div>` : ''}
      </div>` : `<div class="dim" style="font-size:12.5px;margin-top:10px">${aim ? 'AIM тоглолт явагдаж байна — серверт холбогдоод тоглоорой.' : 'AIM горимыг admin эхлүүлнэ.'}</div>`}`;
  }

  /* ---------- BERX TOURNAMENT: цуврал, veto, map-ууд ---------- */
  const FMT = { bo1: 'BO1', bo3: 'BO3', bo5: 'BO5' };
  const STEP = [['setup', 'Баг бүрдүүлэх'], ['veto', 'Map veto'], ['ready', 'Серверт ачаалах'], ['live', 'Тоглолт'], ['finished', 'Дууссан']];
  const sideTxt = (m) => m.side === 'knife' ? 'Knife round → тал сонгоно' : 'Өмнөх map-ын эхлэх талаа солино';
  function seriesCard(d) {
    const sr = d.series, me = A.me(), admin = me && me.admin;
    if (!sr) return '';
    const stepIdx = STEP.findIndex(x => x[0] === sr.status);
    const stepper = `<ol class="tr-steps">${STEP.map(([k, l], i) => `<li class="${i < stepIdx ? 'done' : i === stepIdx ? 'on' : ''}"><span>${i + 1}</span>${l}</li>`).join('')}</ol>`;
    const fmtSeg = `<div class="seg sm">${Object.entries(FMT).map(([k, l]) => `<button class="${sr.format === k ? 'on' : ''}" data-action="tr-format" data-v="${k}" ${admin && sr.status === 'setup' ? '' : 'disabled'}>${l}</button>`).join('')}</div>`;
    const ctrl = admin ? `<div class="row wrap" style="gap:6px">
        ${sr.status === 'setup' ? `<button class="btn sm primary" data-action="tr-veto-start">▶ Veto эхлүүлэх</button>` : ''}
        ${['veto', 'ready'].includes(sr.status) && sr.veto.length ? '<button class="btn sm" data-action="tr-undo">↶ Сүүлийн veto буцаах</button>' : ''}
        ${sr.status === 'ready' ? `<button class="btn sm primary" data-action="tr-load" ${d.online ? '' : 'disabled title="Сервер offline"'}>${icon('send')} Серверт ачаалах</button>` : ''}
        ${sr.status === 'live' && sr.phase === 'warmup' ? `<button class="btn sm primary" data-action="srv-cmd" data-type="match_start" ${d.online ? '' : 'disabled'}>▶ Match эхлүүлэх</button>` : ''}
        ${sr.status !== 'setup' ? `<button class="btn sm danger" data-action="tr-cancel">${sr.status === 'finished' ? 'Шинэ цуврал' : 'Цуцлах'}</button>` : ''}
      </div>` : '';
    return `<div class="card tr-card">
      ${CardHead('trophy', `BERX TOURNAMENT <span class="chip accent" style="margin-left:6px">${FMT[sr.format]}</span>`, fmtSeg)}
      ${stepper}
      ${ctrl}
      ${sr.status === 'live' ? `<div class="tr-turn mine">● Серверт явж байна — Map ${sr.idx + 1}/${sr.maps.length} (${esc(A.mapInfo(sr.maps[sr.idx].map).name)}). ${sr.phase === 'live' ? 'Тоглолт явагдаж байна.' : sr.phase === 'between' ? 'Дараагийн map удахгүй автоматаар ачаалагдана.' : admin ? 'Тоглогчид орсны дараа «▶ Match эхлүүлэх» дарна (knife → тал сонголт автоматаар).' : 'Серверт орж багтайгаа нэгдэнэ үү.'}</div>` : ''}
      ${vetoBoard(d)}
      ${mapsList(d)}
    </div>`;
  }
  function vetoBoard(d) {
    const sr = d.series;
    if (sr.status === 'setup') return `<div class="tr-hint">${sr.format === 'bo1' ? 'BO1: ахлагчид ээлжлэн 3, 3 map ban хийж, үлдсэн 1 map дээр тоглоно.' : sr.format === 'bo3' ? 'BO3: ахлагч бүр 1 map pick → үлдсэнийг ээлжлэн ban → сүүлийн 1 нь decider.' : 'BO5: 1, 1 pick → Баг 1 ban → Баг 2 pick, ban → Баг 1 pick → үлдсэн 1 нь decider.'}
      Ахлагч = багийн 1-р слот. ${A.me() && A.me().admin ? 'Хоёр баг бүрдсэний дараа «Veto эхлүүлэх» дарна.' : 'Admin veto эхлүүлэхийг хүлээнэ үү.'}</div>`;
    const by = Object.fromEntries(sr.veto.map((v, i) => [v.map, { ...v, i }]));
    const order = Object.fromEntries((sr.maps || []).map((m, i) => [m.map, i + 1]));
    const t = sr.turn;
    const banner = t ? `<div class="tr-turn ${t.mine ? 'mine' : ''}"><b>${esc(t.name)}</b>-ийн ахлагч <span class="tr-act ${t.act}">${t.act === 'ban' ? 'BAN' : 'PICK'}</span> хийнэ <span class="dim">· алхам ${t.i + 1}/${sr.sequence.length}</span>${t.mine ? ' — <b class="accent">Таны ээлж</b>' : ''}</div>`
      : sr.status !== 'veto' && sr.maps.length ? '<div class="tr-turn done">✓ Veto дууссан</div>' : '';
    const seq = `<div class="tr-seq">${sr.sequence.map((x, i) => `<span class="${i < sr.veto.length ? 'done' : t && i === t.i ? 'on' : ''} ${x.act}">${x.team === 'team1' ? '1' : '2'} ${x.act === 'ban' ? 'BAN' : 'PICK'}</span>`).join('')}<span class="decider">DECIDER</span></div>`;
    const cards = sr.pool.map(id => {
      const m = A.mapInfo(id), v = by[id], n = order[id], dec = !v && n;
      const cls = v ? v.act === 'ban' ? 'banned' : 'picked' : dec ? 'picked decider' : '';
      const label = v ? `${v.act === 'ban' ? 'BAN' : 'PICK'} · ${esc(sr.names[v.team])}${n ? ` · Map ${n}` : ''}` : dec ? `DECIDER · Map ${n}` : '';
      const canAct = t && t.mine && !v && sr.remaining.includes(id);
      return `<div class="tr-map ${cls}" style="${m.img ? `--img:url(${m.img})` : ''}">
        <span class="nm">${esc(m.name)}</span>${label ? `<span class="tag">${label}</span>` : ''}
        ${canAct ? `<button class="btn sm ${t.act === 'ban' ? 'danger' : 'primary'}" data-action="tr-veto" data-map="${id}">${t.act === 'ban' ? 'BAN' : 'PICK'}</button>` : ''}
      </div>`;
    }).join('');
    return `${banner}${seq}<div class="tr-pool">${cards}</div>`;
  }
  function mapsList(d) {
    const sr = d.series;
    const head = `<h4 class="tr-h">Тоглох map-ууд</h4>`;
    if (!sr.maps || !sr.maps.length) return head + '<div class="tr-empty">Map сонгогдоогүй — veto дууссаны дараа энд харагдана.</div>';
    const res = Object.fromEntries((sr.results || []).map(r => [r.idx, r]));
    const wins = { team1: 0, team2: 0 }; (sr.results || []).forEach(r => { if (wins[r.winner] !== undefined) wins[r.winner]++; });
    const top = sr.winner ? `<div class="tr-winner">🏆 <b>${esc(sr.names[sr.winner])}</b> WIN ${wins[sr.winner]}-${wins[sr.winner === 'team1' ? 'team2' : 'team1']}</div>`
      : (sr.results || []).length ? `<div class="tr-score">${esc(sr.names.team1)} <b>${wins.team1} : ${wins.team2}</b> ${esc(sr.names.team2)}</div>` : '';
    return head + top + `<div class="tr-maplist">${sr.maps.map((m, i) => {
      const r = res[i], mi = A.mapInfo(m.map);
      const cur = sr.status === 'live' && i === sr.idx && !r;
      const win = r && r.winner ? `<span class="win"><b>${esc(sr.names[r.winner])}</b> WIN ${r.winner === 'team1' ? r.score1 : r.score2}-${r.winner === 'team1' ? r.score2 : r.score1}</span>`
        : cur && sr.phase === 'live' ? `<span class="warn">● LIVE ${esc(sr.names.team1)} ${sr.live ? sr.live.score1 : 0} : ${sr.live ? sr.live.score2 : 0} ${esc(sr.names.team2)}</span>`
        : cur ? '<span class="warn">Warmup · тоглогчдыг хүлээж байна</span>' : sr.status === 'live' && i === sr.idx + 1 && sr.phase === 'between' ? '<span class="warn">Удахгүй ачаалагдана...</span>' : '<span class="dim">Тоглоогүй</span>';
      return `<div class="tr-mrow"><span class="tr-mn">MAP ${i + 1}</span><span class="tr-mimg" style="${mi.img ? `--img:url(${mi.img})` : ''}"></span>
        <b>${esc(mi.name)}</b><span class="dim tr-by">${m.by === 'decider' ? 'Decider' : 'Pick · ' + esc(sr.names[m.by])} · ${sideTxt(m)}</span>${win}</div>`;
    }).join('')}</div>`;
  }

  /* ---------- Баг хуваах: 2 том хэсэг (Баг 1 = CT мөр, Баг 2 = T мөр) ---------- */
  function teamCol(d, team, key, tour) {
    const me = A.me(), list = (d.teams && d.teams[team]) || [], cap = (d.cap || {})[team] || 5;
    const sr = d.series, locked = tour && sr && sr.locked;
    const mine = list.some(p => p.userId === me.id), full = list.length >= cap;
    const live = (d.server && d.server.players) || [];
    const name = tour && sr ? sr.names[key] : team === 'CT' ? 'Counter-Terrorists' : 'Terrorists';
    const rename = tour && me.admin && sr && sr.status !== 'live' ? `<details class="tr-rename"><summary title="Нэр солих">✎</summary>
        <div class="row" style="gap:6px;margin-top:6px"><input class="input" id="tr-name-${key}" maxlength="24" value="${esc((sr.customNames || {})[key] || '')}" placeholder="${esc('Team ' + (list[0] ? list[0].nick : '...'))}" style="height:34px">
        <button class="btn sm primary" data-action="tr-name" data-team="${key}">Хадгалах</button></div><div class="dim" style="font-size:11px;margin-top:4px">Хоосон = автомат (1-р слотын хүний нэрээр)</div></details>` : '';
    return `<div class="team-col tr-team ${key}">
      <div class="team-head"><span class="team-badge">${tour ? (key === 'team1' ? '1' : '2') : team}</span><b class="tr-team-name">${esc(name)}</b>${rename}<span class="dim" style="margin-left:auto">${list.length}/${cap}</span></div>
      <div class="team-slots">
        ${Array.from({ length: cap }).map((_, i) => { const p = list[i]; if (!p) return `<div class="team-slot empty"><span>Слот ${i + 1} · хоосон</span></div>`;
          const m = A.member(p.userId); const inSrv = p.steamId && live.some(x => x.steamId === p.steamId);
          return `<div class="team-slot ${i === 0 && tour ? 'captain' : ''}">${Avatar(m || { nick: p.nick }, 34)}<div style="min-width:0;flex:1"><b>${esc(p.nick)}</b>${i === 0 && tour ? ' <span class="chip accent tr-cap">👑 Ахлагч</span>' : ''}<div class="dim" style="font-size:11px">${p.steamId ? (inSrv ? '<span class="win">● Серверт байна</span>' : 'Steam ✓') : '<span class="loss">Steam ID алга</span>'}</div></div>
            ${me.admin && !locked ? moveSelect(p.userId, team) : ''}</div>`; }).join('')}
      </div>
      ${locked ? '<div class="tr-locked">🔒 Баг түгжигдсэн</div>' : mine ? `<button class="btn block" data-action="srv-leave">Багаас гарах</button>` : `<button class="btn ${team === 'CT' ? 'ct-btn' : 't-btn'} block" data-action="srv-join" data-team="${team}" ${full ? 'disabled' : ''}>${full ? 'Баг дүүрсэн' : 'Нэгдэх'}</button>`}
    </div>`;
  }
  function moveSelect(userId, cur) {
    return `<select class="input srv-move" data-srv-move="${userId}" aria-label="Баг солих">${[['CT', 'Баг 1 / CT'], ['T', 'Баг 2 / T'], ['SPEC', 'Spec'], ['NONE', 'Хасах']].map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  }

  function teamsCard(d, tour) {
    const me = A.me();
    const spec = (d.teams && d.teams.SPEC) || [];
    const mySpec = spec.some(p => p.userId === me.id);
    const sr = d.series;
    return `<div class="card tr-teams">
      ${CardHead('crew', tour ? 'Баг хуваах' : 'Багууд')}
      ${!tour && d.arena && d.arena.aim ? `<div class="note mb">🎯 AIM ${d.arena.aim.size}v${d.arena.aim.size}: баг бүрт ${d.arena.aim.size} хүн. Сервер дээр багаа тоглоом дотроо сонгоно.</div>` : ''}
      ${tour ? '<div class="note mb">🛡️ Багт ороогүй хүн тоглолтын серверт орох боломжгүй (SteamID64-ээр түгжинэ). Багийн 1-р слотын хүн = ахлагч (map veto хийнэ).</div>' : ''}
      ${!me.steamId ? '<div class="note warn mb">⚠️ Багт нэгдэхийн тулд Steam ID холбох шаардлагатай (Тохиргоо → Профайл). Сервер таныг SteamID64-ээр таньж багт оруулна.</div>' : ''}
      <div class="teams-grid">${teamCol(d, 'CT', 'team1', tour)}<div class="vs display">VS${tour && sr ? `<small>${FMT[sr.format]}</small>` : ''}</div>${teamCol(d, 'T', 'team2', tour)}</div>
      <div class="spec-row">
        <span class="team-badge spec">SPEC</span>
        <div class="row wrap" style="gap:8px;flex:1">${spec.length ? spec.map(p => `<span class="fp on">${Avatar(A.member(p.userId) || { nick: p.nick }, 22)}${esc(p.nick)}${me.admin && !(tour && sr && sr.locked) ? moveSelect(p.userId, 'SPEC') : ''}</span>`).join('') : '<span class="dim" style="font-size:12.5px">Spectator алга</span>'}</div>
        ${mySpec ? '<button class="btn sm" data-action="srv-leave">Гарах</button>' : '<button class="btn sm" data-action="srv-join" data-team="SPEC">👁 Spectator</button>'}
      </div>
    </div>`;
  }

  // Серверийн хандалт: зөвхөн бүртгэлтэй тоглогч (MatchZy whitelist) + FACEIT cheat-ban шүүлтүүр
  function accessBox(d) {
    const a = d.access; if (!a) return '';
    const seg = (key, on, extra) => `<div class="seg"><button class="${on ? 'on' : ''}" data-action="srv-access" data-key="${key}" data-v="1" ${extra || ''}>ON</button><button class="${!on ? 'on' : ''}" data-action="srv-access" data-key="${key}" data-v="0">OFF</button></div>`;
    return `<div class="adm-box mt">
      <h4>🛡 Серверийн хандалт</h4>
      <div class="dim" style="font-size:12px;margin:0 0 8px">Хэн орохыг дээрх «Серверийн горим» шийднэ (бүртгэлгүй хүн хэзээ ч орохгүй). ${a.unlinked ? `${a.unlinked} гишүүн Steam холбоогүй.` : ''}</div>
      <div class="adm-row"><span>FACEIT cheat-ban шүүлтүүр ${a.faceit ? `<span class="dim">(${a.checked}/${a.registered} шалгасан${a.noFaceit ? ` · ${a.noFaceit} FACEIT-гүй` : ''})</span>` : ''}</span>${seg('faceit', a.faceit, a.faceitKey ? '' : 'disabled title="FACEIT_API_KEY тохируулаагүй"')}</div>
      <div class="dim" style="font-size:11.5px;margin:-2px 0 6px">FACEIT дээр идэвхтэй cheat ban-тай тоглогчийг оруулахгүй. FACEIT данс байхгүй эсвэл API хариу өгөхгүй бол блоклохгүй.</div>
      ${a.blocked && a.blocked.length ? `<div class="note warn">⛔ FACEIT cheat-ban: ${a.blocked.map(b => `<b>${esc(b.nick)}</b> <span class="dim">(${esc(b.reason)})</span>`).join(', ')}</div>` : ''}
    </div>`;
  }

  function adminPanel(d) {
    const s = d.server || {}, f = ui().form, dis = d.online ? '' : 'disabled';
    const st = s.settings || {};
    const numRow = (type, label, min, max, unit, cur) => `<div class="adm-row"><label for="srv-${type}">${label}${cur !== undefined && cur !== null ? ` <span class="dim">(одоо ${esc(cur)})</span>` : ''}</label>
      <div class="row" style="gap:6px"><input class="input" id="srv-${type}" type="number" min="${min}" max="${max}" value="${esc(f[type] ?? '')}" data-srv-form="${type}" placeholder="${min}–${max}${unit ? ' ' + unit : ''}" style="height:36px"><button class="btn sm primary" data-action="srv-num" data-type="${type}" ${dis}>Тавих</button></div></div>`;
    const togRow = (type, label) => `<div class="adm-row"><span>${label}</span><div class="seg"><button data-action="srv-cmd" data-type="${type}" data-arg-value="1" ${dis}>ON</button><button data-action="srv-cmd" data-type="${type}" data-arg-value="0" ${dis}>OFF</button></div></div>`;
    const live = (s.players || []).filter(p => !p.bot);
    return `<div class="card adm-panel">
      ${CardHead('gear', 'Admin Server Control', '<span class="chip accent">ADMIN</span>')}
      ${!d.online ? '<div class="note warn mb">Сервер offline — командууд идэвхгүй.</div>' : ''}
      ${d.online && st.tv_enable === '0' ? '<div class="note warn mb">🎬 GOTV унтраалттай — тоглолтын demo бичигдэхгүй. Серверийн <code>server.cfg</code>-д <code>tv_enable 1</code> мөр нэмээд CS2 серверээ дахин асаана (Launcher → RESTART).</div>' : ''}
      <div class="adm-grid">
        <div class="adm-box">
          <h4>Горим</h4>
          <div class="seg" style="flex-wrap:wrap">${Object.entries(MODE).map(([k, l]) => `<button class="${s.mode === k ? 'on' : ''}" data-action="srv-cmd" data-type="mode" data-arg-value="${k}" ${dis}>${l}</button>`).join('')}</div>
          <h4 class="mt">Map солих <span class="dim" style="font-weight:500">(энгийн тоглолт)</span></h4>
          <div class="seg" style="flex-wrap:wrap">${(d.maps || A.LAN_MAPS).map(id => { const miss = ((d.server && d.server.mapsAvailable) || {})[id] === false, cur = d.server && d.server.map && mapIdOf(d.server.map) === id;
            return `<button class="${cur ? 'on' : ''}" data-action="srv-cmd" data-type="changemap" data-arg-map="${id}" ${dis || (miss ? 'disabled title="Серверт суугаагүй"' : '')}>${esc(A.mapInfo(id).name)}</button>`; }).join('')}</div>
          <h4 class="mt">Match</h4>
          <div class="row wrap" style="gap:6px">
            <button class="btn sm" data-action="srv-cmd" data-type="warmup_start" ${dis}>Warmup эхлүүлэх</button>
            <button class="btn sm" data-action="srv-cmd" data-type="warmup_end" ${dis}>Warmup дуусгах</button>
            <button class="btn sm primary" data-action="srv-cmd" data-type="match_start" ${dis}>${s.paused ? '▶ Үргэлжлүүлэх' : '▶ Match эхлүүлэх'}</button>
            <button class="btn sm" data-action="srv-cmd" data-type="match_restart" ${dis}>↻ Restart</button>
            <button class="btn sm danger" data-action="srv-cmd" data-type="match_stop" ${dis || (s.paused ? 'disabled' : '')}>⏸ Түр зогсоох</button>
            ${s.paused ? '<span class="chip warn">⏸ PAUSE — «Үргэлжлүүлэх» дарвал оноо хэвээр үргэлжилнэ</span>' : ''}
          </div>
          <h4 class="mt">Дараагийн тоглолтын төрөл ${typeChip(d.ranked && d.ranked.matchType === 'ranked')}</h4>
          ${typeSeg(d.ranked && d.ranked.matchType === 'ranked' ? 'ranked' : 'casual', 'comp-type', d.ranked && !d.ranked.competitive.ok ? d.ranked.competitive.why : (!d.online ? 'Сервер offline' : null))}
          <div class="dim rk-why" style="font-size:11.5px;margin-top:6px">${d.ranked && !d.ranked.competitive.ok ? '🏅 ' + esc(d.ranked.competitive.why) : '🏅 Чансаатай 5v5: хожил +150…+230, хожигдол −130…−200 (хувийн үзүүлэлтээр). Бүх 10 тоглогч Steam-ээ BERX-тэй холбосон байх ёстой.'}</div>
          <h4 class="mt">Bot</h4>
          <div class="row wrap" style="gap:6px">
            <button class="btn sm ct-btn" data-action="srv-cmd" data-type="bot_add" data-arg-team="CT" ${dis}>+ CT bot</button>
            <button class="btn sm t-btn" data-action="srv-cmd" data-type="bot_add" data-arg-team="T" ${dis}>+ T bot</button>
            <button class="btn sm" data-action="srv-cmd" data-type="bot_kick" ${dis}>Бүх bot хасах</button>
          </div>
        </div>
        <div class="adm-box">
          <h4>Тохиргоо</h4>
          ${numRow('roundtime', 'Round time', 1, 60, 'мин', st.mp_roundtime)}
          ${numRow('maxrounds', 'Max rounds', 1, 60, '', st.mp_maxrounds)}
          ${numRow('startmoney', 'Start money', 0, 60000, '$', st.mp_startmoney)}
          ${numRow('freezetime', 'Freeze time', 0, 60, 'сек', st.mp_freezetime)}
        </div>
        <div class="adm-box">
          <h4>Сонголт</h4>
          ${togRow('friendlyfire', 'Friendly fire')}${togRow('overtime', 'Overtime')}${togRow('knife', 'Knife round')}${togRow('infinite_ammo', 'Infinite ammo')}
          <h4 class="mt">Тоглогч kick</h4>
          ${live.length ? live.map(p => `<div class="adm-row"><span>${esc(p.name)} ${p.team ? `<span class="chip" style="height:18px;font-size:10px">${p.team}</span>` : ''}</span>${p.steamId ? `<button class="btn sm danger" data-action="srv-kick" data-steam="${p.steamId}" data-name="${esc(p.name)}" ${dis}>Kick</button>` : '<span class="dim" style="font-size:11px">SteamID алга</span>'}</div>`).join('') : '<div class="dim" style="font-size:12.5px">Серверт тоглогч алга</div>'}
        </div>
      </div>
      ${accessBox(d)}
      <h4 class="mt">Командын түүх</h4>
      <div class="cmd-log">${(d.commands || []).length ? d.commands.map(c => `<div class="cmd-row"><span class="chip ${c.status === 'done' ? 'win' : c.status === 'failed' ? 'loss' : 'warn'}" style="height:20px;font-size:10.5px">${c.status}</span><b>${esc(c.label)}</b><span class="dim mono">${esc(Object.values(c.args || {}).join(' '))}</span><span class="dim" style="margin-left:auto;font-size:11px">${U.timeAgo(c.createdAt)}</span>${c.output && c.status === 'failed' ? `<div class="loss" style="width:100%;font-size:11.5px">${esc(c.output)}</div>` : ''}</div>`).join('') : '<div class="dim" style="font-size:12.5px">Команд алга</div>'}</div>
    </div>`;
  }

  function render() {
    const u = ui(), me = A.me();
    if (!u.data && !u.loading) { u.loading = true; setTimeout(fetchState, 0); }
    const d = u.data;
    return `
      ${U.Hero({ kicker: 'BERX CS2 CREW · PRIVATE SERVER', title: 'BERX', accent: 'ARENA', lead: 'Манай хувийн CS2 сервер — map сонго, багт нэгд, нэг товчоор холбогд.' })}
      ${u.error ? `<div class="note warn mb">⚠️ ${esc(u.error)}${/does not exist|PGRST205|schema cache/.test(u.error) ? ' — Supabase дээр supabase/003_server.sql ажиллуулна уу.' : ''}</div>` : ''}
      ${!d ? '<div class="card empty-state"><div class="e">⏳</div>Серверийн төлөв ачаалж байна...</div>' : `
      ${statusCard(d)}
      ${me && me.admin && d.online ? modeCard(d) : ''}
      ${workshopBanner(d)}
      <div class="mt">${modeTabs(d)}</div>
      ${curTab(d) === 'aim'
        ? `<div class="grid cols" style="--c:1fr 1.15fr"><div class="card">${aimSection(d)}</div>${teamsCard(d, false)}</div>`
        : `${teamsCard(d, true)}<div class="mt">${seriesCard(d)}</div>`}
      ${d.online && d.server && d.server.players && d.server.players.length ? `<div class="card mt">${CardHead('users', 'Серверт байгаа тоглогчид')}<div class="row wrap" style="gap:8px">${d.server.players.map(p => `<span class="chip ${p.team === 'CT' ? 'ct-chip' : p.team === 'T' ? 't-chip' : ''}">${p.bot ? '🤖 ' : ''}${esc(p.name)}${p.ping !== null && p.ping !== undefined && !p.bot ? ` · ${p.ping}ms` : ''}</span>`).join('')}</div></div>` : ''}
      ${me && me.admin ? `<div class="mt">${adminPanel(d)}</div>` : ''}`}`;
  }

  const actions = {
    'srv-vote'(el) { act('server.vote', { map: el.dataset.map }); },
    'srv-join'(el) { act('server.join', { team: el.dataset.team }, el.dataset.team === 'SPEC' ? 'Spectator боллоо 👁' : `${el.dataset.team} багт нэгдлээ`); },
    'srv-leave'() { act('server.leave', {}); },
    'tr-format'(el) { act('series.setup', { format: el.dataset.v }); },
    'tr-name'(el) { const k = el.dataset.team, v = document.getElementById('tr-name-' + k)?.value || ''; act('series.name', { team: k, name: v.trim() || null }, 'Багийн нэр хадгалагдлаа'); },
    'tr-veto-start'() { const sr = ui().data.series; window.BerxApp.confirm(`${FMT[sr.format]} map veto эхлүүлэх үү? Багийн бүрэлдэхүүн түгжигдэнэ (ахлагч = 1-р слот).`, () => act('series.veto_start', {}, 'Veto эхэллээ')); },
    'tr-veto'(el) {
      const sr = ui().data.series, t = sr.turn, m = A.mapInfo(el.dataset.map).name;
      window.BerxApp.confirm(`${m} — ${t.act === 'ban' ? 'BAN' : 'PICK'} хийх үү?`, () => act('series.veto', { map: el.dataset.map }, `${m} ${t.act === 'ban' ? 'ban' : 'pick'} хийгдлээ`));
    },
    'tr-undo'() { window.BerxApp.confirm('Сүүлийн veto алхмыг буцаах уу?', () => act('series.veto_undo', {}, 'Буцаагдлаа')); },
    'tr-cancel'() { const fin = ui().data.series.status === 'finished'; window.BerxApp.confirm(fin ? 'Шинэ цуврал эхлүүлэх үү? (Дууссан цуврал тоглолтын түүхэд хадгалагдсан.)' : 'Цувралыг цуцлах уу? Veto, үр дүн арилж, баг дахин нээгдэнэ. Серверт явж байвал зогсооно.', () => act('series.cancel', {}, fin ? 'Шинэ цуврал' : 'Цуцлагдлаа')); },
    'tr-load'() { const sr = ui().data.series; window.BerxApp.confirm(`${sr.names.team1} vs ${sr.names.team2} (${FMT[sr.format]}) — 1-р map-ыг (${A.mapInfo(sr.maps[0].map).name}) серверт ачаалах уу? Зөвхөн багийн тоглогчид серверт орно.`, () => cmd('series_load', { id: sr.id }, 'Цувралыг серверт ачаалах')); },
    'srv-cmd'(el) {
      const args = {}; Object.keys(el.dataset).filter(k => k.startsWith('arg')).forEach(k => { args[k.slice(3).toLowerCase()] = el.dataset[k]; });
      const type = el.dataset.type, label = (ui().data && ui().data.commandTypes && ui().data.commandTypes[type]) || type;
      const danger = ['match_restart', 'changemap', 'mode'].includes(type);
      if (danger) window.BerxApp.confirm(`«${label}${args.map ? ' → ' + A.mapInfo(args.map).name : args.value ? ' → ' + args.value : ''}» — серверт илгээх үү?`, () => cmd(type, args, label));
      else cmd(type, args, label);
    },
    'srv-num'(el) {
      const type = el.dataset.type, v = document.getElementById('srv-' + type)?.value;
      if (v === '' || v === undefined) return window.BerxApp.toast('Утга оруулна уу', '⚠️');
      cmd(type, { value: v }, (ui().data.commandTypes || {})[type]);
    },
    'srv-tab'(el) { ui().tab = el.dataset.tab === 'aim' ? 'aim' : 'competitive'; return true; },
    'aim-set'(el) { const f = ui().aim, k = el.dataset.k; if (!['size', 'weapon', 'rounds'].includes(k)) return; f[k] = k === 'weapon' ? el.dataset.v : Number(el.dataset.v); if (k === 'rounds' && f.rounds === 10) f.ranked = false; ui().aimTouched = true; return true; },
    'aim-type'(el) { const f = ui().aim; f.ranked = el.dataset.v === 'ranked' && f.rounds !== 10; ui().aimTouched = true; return true; },
    'comp-type'(el) {
      const v = el.dataset.v === 'ranked' ? 'ranked' : 'casual';
      window.BerxApp.confirm(`Дараагийн Competitive тоглолтыг «${v === 'ranked' ? 'Чансаатай' : 'Энгийн'}» болгох уу? Төрөл тоглолт эхлэх (going live) үед түгжигдэнэ.`, () => cmd('match_type', { value: v }, 'Тоглолтын төрөл'));
    },
    'aim-start'(el) {
      const f = ui().aim, map = el.dataset.map, m = wsList(ui().data).find(x => x.id === map) || { name: map };
      window.BerxApp.confirm(`${m.name} дээр ${f.ranked && f.rounds !== 10 ? 'ЧАНСААТАЙ' : 'энгийн'} AIM ${f.size}v${f.size} (${WEAPON_LABELS[f.weapon]}, First to ${f.rounds}) эхлүүлэх үү? Одоогийн тоглолт зогсож, сервер Workshop map ачаална. Одоогийн серверийн тохиргоо хадгалагдаж, Competitive руу буцахад сэргээгдэнэ.`,
        () => { ui().aimTouched = false; cmd('aim_start', { map, size: f.size, weapon: f.weapon, rounds: f.rounds, ranked: !!f.ranked && f.rounds !== 10 }, 'AIM 1V1 эхлүүлэх'); });
    },
    // Rematch = шинэ тоглолт (шинэ ID). Төрлийг тодорхой баталгаажуулж илгээнэ.
    'aim-rematch'() { const f = ui().aim; ui().aimTouched = false; cmd('aim_rematch', { size: f.size, weapon: f.weapon, rounds: f.rounds, ranked: !!f.ranked && f.rounds !== 10 }, `AIM дахин тоглох (${f.ranked && f.rounds !== 10 ? 'Чансаатай' : 'Энгийн'})`); },
    'aim-stop'() {
      const map = document.getElementById('aim-back-map')?.value || 'mirage';
      window.BerxApp.confirm(`AIM-ийг дуусгаж, өмнөх серверийн тохиргоог сэргээн ${A.mapInfo(map).name} (Competitive) руу шилжих үү?`, () => { ui().tab = 'competitive'; cmd('aim_stop', { map }, 'Competitive руу буцах'); });
    },
    'srv-mode'(el) {
      const v = el.dataset.v, msg = { closed: 'Серверийг ХААХ уу? Админаас бусад хүнийг серверээс гаргана.', casual: 'Энгийн тоглолт нээх үү? Бүх бүртгэлтэй гишүүн серверт орж чадна.', tournament: 'Тэмцээний горим уу? Зөвхөн BERX TOURNAMENT-ийн хоёр багийн гишүүд орно, бусдыг гаргана.' }[v];
      window.BerxApp.confirm(msg, () => act('server.access', { mode: v }, 'Серверийн горим солигдлоо'));
    },
    'srv-access'(el) {
      const key = el.dataset.key, on = el.dataset.v === '1';
      const msg = key === 'whitelist' ? (on ? 'Зөвхөн BERX сайтад бүртгэлтэй (Steam холбосон) хүн серверт орно. Бүртгэлгүй хүн серверт байгаа бол гаргана. Асаах уу?' : 'Whitelist-ийг унтраавал хэн ч серверт орж чадна. Унтраах уу?')
        : (on ? 'FACEIT дээр идэвхтэй cheat ban-тай тоглогчийг серверт оруулахгүй. Асаах уу?' : 'FACEIT cheat-ban шүүлтүүрийг унтраах уу?');
      window.BerxApp.confirm(msg, () => act('server.access', { [key]: on }, 'Серверийн хандалт шинэчлэгдлээ'));
    },
    'srv-kick'(el) { window.BerxApp.confirm(`${el.dataset.name}-г серверээс kick хийх үү?`, () => cmd('kick', { steamId: el.dataset.steam }, 'Kick')); },
    'srv-copy'(el) { (navigator.clipboard?.writeText(el.dataset.text) || Promise.reject()).then(() => window.BerxApp.toast('Connect команд хуулагдлаа — CS2 console-д paste хийнэ (~ товч)', '📋')).catch(() => window.BerxApp.toast('Хуулах боломжгүй', '⚠️')); }
  };

  let timer = null;
  const onPing = () => fetchState();
  function mount(root) {
    // app.js нь render бүрт mount-ыг дууддаг — timer-ийг дахин эхлүүлбэл (6с-ээс олон render) polling хэзээ ч ажиллахгүй
    if (!timer) timer = setInterval(() => { if (!document.hidden && window.BerxApp.route === 'server') fetchState(); }, 6000);
    document.removeEventListener('berx:server', onPing); document.addEventListener('berx:server', onPing);
    root.querySelectorAll('[data-srv-form]').forEach(el => el.addEventListener('input', () => { ui().form[el.dataset.srvForm] = el.value; }));
    root.querySelectorAll('[data-srv-move]').forEach(el => el.addEventListener('change', () => act('server.move', { userId: el.dataset.srvMove, team: el.value }, 'Баг солигдлоо')));
  }
  function unmount() { clearInterval(timer); timer = null; document.removeEventListener('berx:server', onPing); ui().data = null; }

  window.BerxPages.server = { render, mount, unmount, actions, fetchState };
})();
