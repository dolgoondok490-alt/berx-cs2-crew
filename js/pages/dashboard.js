/* Нүүр хуудас — BRP (BERX Rank Points) нь гол чансаа.
 *   1. Миний BRP + дараагийн зэрэглэл хүртэлх зай (bar) + ⓘ зэрэглэлийн хүснэгт
 *   2. BRP статистик (BERX ARENA серверийн бодит тоглолтоос; шүүлтүүртэй, багтай харьцуулсан баар)
 *   3. Сүүлийн тоглолтууд
 *  Тоглох урилга, Awards, Leaderboard энд байхгүй (Leaderboard тусдаа хуудсанд). */
(function () {
  'use strict';
  const U = window.BerxUI, A = window.BerxAPI, R = window.BerxRank;
  const { icon, esc, CardHead } = U;
  const ui = () => (window.BerxApp.ui.dash ||= { f: { type: 'all', range: 'all', mode: 'competitive', map: 'all' }, stats: null, statsKey: null, loading: false, error: null, recent: null, recentLoading: false });
  const num = (n) => Number(n).toLocaleString('en-US');
  const get = (p) => fetch('api/' + p, { credentials: 'same-origin', cache: 'no-store' }).then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Алдаа'); return j; });
  const rerender = () => { if ((location.hash || '#dashboard') === '#dashboard' || location.hash === '') window.BerxApp.render(); };
  const RK = () => window.BerxPages.ranking;

  /* ---------- өгөгдөл ---------- */
  function loadStats() {
    const u = ui(), f = u.f, key = JSON.stringify(f);
    if (u.loading && u.statsKey === key) return;
    u.loading = true; u.statsKey = key; u.error = null;
    get(`berx/ranking/stats?type=${f.type}&range=${f.range}&mode=${f.mode}&map=${encodeURIComponent(f.map)}`)
      .then(d => { if (u.statsKey === key) u.stats = d; })
      .catch(e => { if (u.statsKey === key) u.error = e.message; })
      .finally(() => { if (u.statsKey === key) u.loading = false; rerender(); });
  }
  function loadRecent() {
    const u = ui(); if (u.recentLoading) return;
    u.recentLoading = true;
    get('berx/matches?limit=8').then(d => { u.recent = d; }).catch(() => { u.recent = { items: [], error: true }; }).finally(() => { u.recentLoading = false; rerender(); });
  }

  /* ---------- 1. BRP карт ---------- */
  function brpCard() {
    const ru = RK().ui();
    if (!ru.me) {
      if (!ru.loading && !ru.error) setTimeout(() => RK().load(), 0);
      return `<div class="card db-brp"><div class="empty-state"><div class="e">${ru.error ? '⚠️' : '⏳'}</div>${ru.error ? esc(ru.error) : 'Чансаа ачаалж байна...'}</div></div>`;
    }
    const p = ru.me.player, r = R.byId(p.rank), nx = p.next;
    const span = nx ? nx.min - r.min : 1, prog = nx ? Math.max(0, Math.min(100, Math.round((p.brp - r.min) / span * 100))) : 100;
    return `<div class="card db-brp rk-${r.id}" style="--rk-glow:${r.glow}">
      <button class="icon-btn db-info" data-action="rank-info" aria-label="Зэрэглэлийн хүснэгт" title="Зэрэглэлүүд">${icon('alert')}</button>
      <div class="db-brp-main">
        <div class="db-brp-em">${R.emblem(r.id, 96, { unranked: p.unranked })}</div>
        <div style="flex:1;min-width:0">
          <div class="kpi-label">BERX чансаа</div>
          <div class="display db-rank">${p.unranked ? 'Чансаагүй' : esc(p.rankName)}</div>
          <div class="db-brp-val"><b class="mono">${num(p.brp)}</b><span>BRP</span>${p.position ? `<span class="chip">#${p.position}</span>` : ''}${p.last ? `<span class="chip ${p.last.delta >= 0 ? 'win' : 'loss'}">${R.fmtDelta(p.last.delta)}</span>` : ''}</div>
        </div>
      </div>
      <div class="db-prog">
        <div class="row between db-prog-lbl"><span><b>${r.name}</b> <span class="dim mono">${num(r.min)}</span></span>
          <span>${nx ? `<b class="accent mono">${num(nx.need)}</b> <span class="dim">BRP дутуу →</span> <b>${nx.name}</b> <span class="dim mono">${num(nx.min)}</span>` : '<b>Хамгийн дээд зэрэглэл</b>'}</span></div>
        <div class="db-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${prog}" aria-label="Дараагийн зэрэглэл хүртэл"><i style="width:${prog}%"></i></div>
      </div>
      <div class="db-brp-st">
        <div><span class="kpi-label">Оргил</span><b class="mono">${num(p.peak)}</b></div>
        <div><span class="kpi-label">Ranked тоглолт</span><b class="mono">${p.matches}</b></div>
        <div><span class="kpi-label">Хожил / Хожигдол</span><b class="mono">${p.wins} / ${p.losses}</b></div>
        <div><span class="kpi-label">Win rate</span><b class="mono">${p.winRate === null ? '—' : p.winRate + '%'}</b></div>
      </div>
    </div>`;
  }
  function rankInfoModal() {
    return U.Modal(`<div class="modal-body"><h3 style="margin:0 0 12px;font-size:20px">Зэрэглэлүүд</h3>
      <div class="db-ranks">${R.RANKS.map(r => `<div class="db-rank-row rk-${r.id}">${R.emblem(r.id, 40)}<b>${r.name}</b><span class="mono dim">${num(r.min)}${r.max ? ' – ' + num(r.max) : '+'} BRP</span></div>`).join('')}</div>
      <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-action="close-modal">Хаах</button></div></div>`, { size: 'sm' });
  }

  /* ---------- 2. BRP статистик ---------- */
  const METRIC = [
    ['winRate', 'Win rate', (v) => v + '%', 'pp'],
    ['adr', 'ADR', (v) => v.toFixed(1), ''],
    ['kd', 'K/D', (v) => v.toFixed(2), ''],
    ['kpr', 'K/R', (v) => v.toFixed(2), ''],
    ['hs', 'Headshot %', (v) => Math.round(v) + '%', 'pp'],
    ['apr', 'Assist / round', (v) => v.toFixed(2), ''],
    ['mvp', 'MVP / тоглолт', (v) => v.toFixed(2), '']
  ];
  function deltaH(d, unit) {
    if (d === null || d === undefined || d === 0) return '';
    const up = d > 0, a = Math.abs(d);
    const t = unit === 'pp' ? Math.round(a) + '%' : a >= 10 ? a.toFixed(1) : a.toFixed(2);
    return `<span class="db-d ${up ? 'up' : 'down'}" title="Сүүлийн 10 тоглолт өмнөхөөсөө">${up ? '↑' : '↓'} ${t}</span>`;
  }
  function barH(c) {
    if (!c) return '<div class="db-seg off"><i></i><i></i><i></i></div>';
    const zone = c.p >= 2 / 3 ? 2 : c.p <= 1 / 3 ? 0 : 1;
    return `<div class="db-seg" title="Багийн ${c.n} гишүүнтэй харьцуулсан байр">${[0, 1, 2].map(i => `<i class="${i === zone ? (i === 2 ? 'hi' : i === 0 ? 'lo' : 'mid') : ''}"></i>`).join('')}<b style="left:${Math.round(c.p * 100)}%"></b></div>`;
  }
  const sel = (k, cur, opts) => `<label class="db-f"><span>${{ type: 'Тоглолтын төрөл', range: 'Хугацаа', mode: 'Горим', map: 'Map' }[k]}</span>
    <select class="input" data-dash-f="${k}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  function statsCard() {
    const u = ui(), d = u.stats, f = u.f;
    if (!d && !u.loading && !u.error) setTimeout(loadStats, 0);
    const maps = d ? d.maps : [];
    const filters = `<div class="db-filters">
      ${sel('type', f.type, [['all', 'Бүх төрөл'], ['ranked', 'Ranked'], ['casual', 'Casual']])}
      ${sel('range', f.range, [['all', 'Бүх хугацаа'], ['30', 'Сүүлийн 30 хоног'], ['7', 'Сүүлийн 7 хоног']])}
      ${sel('mode', f.mode, [['competitive', '5v5'], ['aim1v1', 'AIM 1v1'], ['aim2v2', 'AIM 2v2'], ['all', 'Бүх горим']])}
      ${sel('map', f.map, [['all', 'Бүх map'], ...maps.map(m => [m, String(m).replace(/^de_/, '')])])}
    </div>`;
    let body;
    if (u.error) body = `<div class="empty-state"><div class="e">⚠️</div>${esc(u.error)}</div>`;
    else if (!d) body = '<div class="empty-state"><div class="e">⏳</div>Статистик ачаалж байна...</div>';
    else if (!d.user.steamLinked) body = '<div class="empty-state"><div class="e">🔗</div>Steam-ээ холбосны дараа BERX серверийн статистик тань энд гарна (Тохиргоо → Профайл).</div>';
    else if (!d.totals.matches) body = '<div class="empty-state"><div class="e">🎯</div>Энэ шүүлтүүрт тоглолт алга.</div>';
    else body = `<div class="db-perf ${u.loading ? 'loading' : ''}">${METRIC.map(([k, label, fmt, unit]) => d.metrics[k] === null || d.metrics[k] === undefined ? '' : `<div class="db-m">
        <div class="db-m-v"><b>${fmt(d.metrics[k])}</b>${deltaH(d.delta[k], unit)}</div><div class="db-m-l">${label}</div>${barH(d.crew[k])}</div>`).join('')}</div>
      <div class="db-other">
        ${[['Тоглолт', d.totals.matches], ['Нийт хожил', d.totals.wins], ['Нийт kill', d.totals.kills], ['Headshot', d.totals.headshots], ['MVP', d.totals.mvps]].filter(x => x[1] !== null && x[1] !== undefined)
          .map(([l, v]) => `<div class="db-o"><b class="mono">${num(v)}</b><span>${l}</span></div>`).join('')}
      </div>
      <div class="dim db-note">Сум: сүүлийн ${d.deltaBasis.recent} тоглолт өмнөх ${d.deltaBasis.before} тоглолттойгоо харьцуулсан. Баар: багийн ${d.crewSize} гишүүнтэй (≥3 тоглолт) харьцуулсан байр — ногоон = дээд гуравны нэг. Зөвхөн BERX ARENA серверт бүртгэгдсэн өгөгдөл (clutch, entry, flash бүртгэгддэггүй).</div>`;
    return `<div class="card">${CardHead('stats', 'BRP статистик')}${filters}${body}</div>`;
  }

  /* ---------- 3. Сүүлийн тоглолтууд ---------- */
  function recentCard() {
    const u = ui(), M = window.BerxPages.matches;
    if (!u.recent && !u.recentLoading) setTimeout(loadRecent, 0);
    const items = (u.recent && u.recent.items) || [];
    return `<div class="card">${CardHead('history', 'Сүүлийн тоглолтууд', `<a class="link" href="#matches">Бүгд ${icon('arrow').replace('<svg', '<svg style="width:13px"')}</a>`)}
      ${!u.recent ? '<div class="empty-state"><div class="e">⏳</div>Ачаалж байна...</div>'
        : u.recent.needSteam ? '<div class="empty-state"><div class="e">🔗</div>Steam-ээ холбосны дараа таны тоглолтууд энд гарна.</div>'
        : items.length ? `<div class="mh-list">${items.map(m => M.row(m)).join('')}</div>` : '<div class="empty-state"><div class="e">🎮</div>BERX серверт тоглосон тоглолт алга.</div>'}</div>`;
  }

  function render() {
    const hero = U.Hero({ kicker: 'BERX CS2 CREW · BRP', title: 'BERX', accent: 'CS2 CREW', logo: true });
    if (!A.isLive()) return hero + '<div class="card empty-state"><div class="e">🛰️</div>BRP чансаа, статистик зөвхөн BERX ARENA сервертэй холбогдсон сайтад харагдана.</div>';
    return `${hero}${window.BerxNotify ? window.BerxNotify.banner() : ''}${brpCard()}<div class="mt">${statsCard()}</div><div class="mt">${recentCard()}</div>`;
  }

  const actions = {
    'rank-info'() { window.BerxApp.modal = rankInfoModal(); return true; },
    'mh-open'(el) { window.BerxPages.matches.openMatch(el.dataset.id); },
    'rk-open'(el) { window.BerxPages.matches.openMatch(el.dataset.id); }
  };
  function onChange(e) {
    const k = e.target && e.target.dataset && e.target.dataset.dashF; if (!k) return;
    const u = ui(); u.f[k] = e.target.value; if (k === 'mode') u.f.map = 'all';
    loadStats(); rerender();
  }
  // render бүрт дуудагдана (pageEl шинэ) → зөвхөн listener; ачаалалт нь нэг удаа (эсвэл 60с-ээс хуучирсан үед)
  function mount(root) {
    const u = ui();
    (root || document).addEventListener('change', onChange);
    u.root = root || document;
    if (A.isLive() && (!u.visitAt || Date.now() - u.visitAt > 60e3)) {
      u.visitAt = Date.now();
      const r = RK(); if (!r.ui().loading) r.load();
      u.statsKey = null; loadStats(); if (!u.recentLoading) { u.recent = u.recent || null; loadRecent(); }
    }
  }
  function unmount() { const u = ui(); if (u.root) u.root.removeEventListener('change', onChange); u.root = null; u.visitAt = 0; }

  window.BerxPages = window.BerxPages || {};
  window.BerxPages.dashboard = { render, mount, unmount, actions, ui };
})();
