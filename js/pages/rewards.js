/* ШАГНАЛ — шагнал / даалгавар. Ялагчийг сайт BRP-ийн бодит түүхээс (ledger) тодорхойлно; admin шагнал нэмж, олгосныг тэмдэглэнэ. */
(function () {
  'use strict';
  const U = window.BerxUI, A = window.BerxAPI;
  const { icon, esc, CardHead } = U;
  const ui = () => (window.BerxApp.ui.rewards ||= { data: null, loading: false, error: null, at: 0 });
  const num = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-US'));
  const RK = () => window.BerxPages.ranking;

  function load() {
    const u = ui(); if (u.loading) return; u.loading = true;
    fetch('api/berx/rewards', { credentials: 'same-origin', cache: 'no-store' }).then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; })
      .then(j => { u.data = j; u.error = null; u.at = Date.now(); }).catch(e => { u.error = e.message; })
      .finally(() => { u.loading = false; if (location.hash === '#rewards') window.BerxApp.render(); });
  }
  async function act(type, payload, okMsg) {
    try {
      const r = await fetch('api/action', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, payload }) });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      if (okMsg) window.BerxApp.toast(okMsg, '✅');
    } catch (e) { window.BerxApp.toast(e.message, '⚠️'); }
    ui().at = 0; load();
  }

  // first_rank: одоогийн тэргүүлэгч ба зорилгоос хэр зайтай (BERX чансааны жагсаалтаас)
  function progress(it) {
    if (!it.cond || it.cond.type !== 'first_rank' || it.status !== 'open') return '';
    const rk = RK() && RK().ui(); const b = rk && rk.board;
    if (!b) { if (rk && !rk.loading && !rk.error) setTimeout(() => RK().load(), 0); return '<div class="dim rw-prog">Чансаа ачаалж байна...</div>'; }
    const lead = b.ranked[0], me = A.me(), mine = b.ranked.find(x => x.userId === (me && me.id));
    const bar = (v) => `<div class="rw-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${it.cond.min}" aria-valuenow="${v}"><i style="width:${Math.min(100, Math.round(v / it.cond.min * 100))}%"></i></div>`;
    return `<div class="rw-prog">
      ${lead ? `<div class="row between"><span>Тэргүүлэгч: <b>${esc(lead.nick)}</b></span><span class="mono">${num(lead.brp)} / ${num(it.cond.min)} BRP</span></div>${bar(lead.brp)}` : '<div class="dim">Чансаатай тоглогч алга</div>'}
      ${mine && mine !== lead ? `<div class="row between mt" style="font-size:12.5px"><span>Та</span><span class="mono">${num(mine.brp)} BRP · ${num(Math.max(0, it.cond.min - mine.brp))} дутуу</span></div>${bar(mine.brp)}` : ''}
    </div>`;
  }
  function card(it, admin) {
    const st = { open: ['Нээлттэй', 'warn'], won: ['Ялагч тодорсон', 'win'], delivered: ['✓ Олгосон', 'win'], closed: ['Хаагдсан', ''] }[it.status] || ['', ''];
    const cond = it.cond && it.cond.type === 'first_rank' ? `${it.cond.rankName} (${num(it.cond.min)} BRP)-д анх хүрсэн 1 хүн` : 'Админ ялагчийг сонгоно';
    const w = it.winner;
    const members = A.members();
    const adminRow = admin ? `<div class="rw-admin row wrap">
        ${it.status !== 'delivered' ? `<select class="input" data-rw-winner="${esc(it.id)}" aria-label="Ялагч сонгох" style="height:36px;max-width:220px"><option value="">${w ? 'Ялагч солих / арилгах…' : 'Ялагч сонгох…'}</option>${members.map(m => `<option value="${esc(m.id)}">${esc(m.nick)}</option>`).join('')}${w ? '<option value="__none">— Ялагчийг арилгах</option>' : ''}</select>` : ''}
        ${w && it.status === 'won' ? `<button class="btn sm primary" data-action="rw-deliver" data-id="${esc(it.id)}">✓ Олгосон гэж тэмдэглэх</button>` : ''}
        ${it.status === 'delivered' ? `<button class="btn sm" data-action="rw-deliver" data-id="${esc(it.id)}" data-undo="1">↶ Олгоогүй болгох</button>` : ''}
        ${it.status === 'closed' ? `<button class="btn sm" data-action="rw-close" data-id="${esc(it.id)}" data-reopen="1">Дахин нээх</button>` : it.status !== 'delivered' ? `<button class="btn sm" data-action="rw-close" data-id="${esc(it.id)}">Хаах</button>` : ''}
        ${it.status !== 'delivered' ? `<button class="btn sm danger" data-action="rw-delete" data-id="${esc(it.id)}">Устгах</button>` : ''}
      </div>` : '';
    return `<article class="card rw-card ${esc(it.status)}">
      ${it.skin && it.skin.image ? `<div class="rw-img" style="--rc:${esc(it.skin.color || '#eb4b4b')}"><img src="${esc(it.skin.image)}" alt="${esc(it.prize)}" loading="lazy"><span class="chip ${st[1]} rw-st">${st[0]}</span></div>` : ''}
      <div class="rw-top">
        <div class="rw-prize">${it.skin && it.skin.image ? '' : `<span class="rw-icon">${icon('crown')}</span>`}<div><div class="kpi-label">Шагнал${it.skin ? ` · <span style="color:${esc(it.skin.color)}">${esc(it.skin.rarity)}</span>` : ''}</div>
          <div class="rw-prize-name">${esc(it.skin ? it.skin.weapon + ' | ' + it.skin.name : it.prize)}</div>${it.skin && it.skin.wear ? `<div class="dim" style="font-size:12.5px;font-weight:700">${esc(it.skin.wear)}</div>` : ''}</div></div>
        ${it.skin && it.skin.image ? '' : `<span class="chip ${st[1]}">${st[0]}</span>`}
      </div>
      <h3 class="rw-title">${esc(it.title)}</h3>
      <div class="rw-cond">🎯 ${esc(cond)}</div>
      ${it.description ? `<p class="dim rw-desc">${esc(it.description)}</p>` : ''}
      ${w ? `<div class="rw-winner ${w.me ? 'me' : ''}">🏆 Ялагч: <b>${esc(w.nick)}</b>${w.me ? ' <span class="chip accent">Та!</span>' : ''} <span class="dim">· ${U.fmtDate(w.at)}${w.brp ? ` · ${num(w.brp)} BRP` : ''}${w.auto ? '' : ' · админ сонгосон'}</span>
        ${it.status === 'delivered' ? `<div class="win" style="font-size:12.5px;margin-top:4px">✓ Шагнал олгогдсон${it.deliveredAt ? ' · ' + U.fmtDate(it.deliveredAt) : ''}</div>` : w.me ? '<div class="dim" style="font-size:12.5px;margin-top:4px">Админ тантай холбогдож Steam trade-ээр шагналыг өгнө.</div>' : ''}</div>` : progress(it)}
      ${adminRow}
    </article>`;
  }
  // Skin каталог (skin inventory-тай ижил файл) — admin формд нэрээр хайна
  let skins = null, skinLoading = false;
  function skinOptions() {
    if (!skins) { if (!skinLoading) { skinLoading = true; fetch('assets/data/skins-catalog.json', { cache: 'force-cache' }).then(r => r.json()).then(c => { skins = c.items.filter(x => ['weapon', 'knife', 'gloves'].includes(x.k)).map(x => ({ id: x.id, label: `${x.wn} | ${x.n}` })); window.BerxApp.render(); }).catch(() => { skinLoading = false; }); } return ''; }
    return skins.map(x => `<option value="${esc(x.label)}"></option>`).join('');
  }
  function form(ranks) {
    return `<details class="card rw-form mb"><summary>${icon('plus')} Шинэ шагнал / даалгавар нэмэх <span class="chip accent">ADMIN</span></summary>
      <div class="rw-grid">
        <label>Гарчиг<input class="input" id="rw-title" maxlength="80" placeholder="Жишээ: DOMINATOR-т анх хүрсэн тоглогч"></label>
        <label>Skin (каталогоос хайх)<input class="input" id="rw-skin" list="rw-skins" placeholder="Жишээ: AWP | Asiimov" autocomplete="off"><datalist id="rw-skins">${skinOptions()}</datalist></label>
        <label>Элэгдэл<select class="input" id="rw-wear">${['Factory New', 'Minimal Wear', 'Field-Tested', 'Well-Worn', 'Battle-Scarred'].map(w => `<option ${w === 'Minimal Wear' ? 'selected' : ''}>${w}</option>`).join('')}</select></label>
        <label>Эсвэл бусад шагнал (skin биш)<input class="input" id="rw-prize" maxlength="80" placeholder="Жишээ: 20,000₮ дансаар"></label>
        <label>Нөхцөл<select class="input" id="rw-cond">${ranks.filter(r => r.min > 0).map(r => `<option value="rank:${r.id}">${r.name} (${num(r.min)} BRP)-д анх хүрсэн</option>`).join('')}<option value="manual">Админ ялагчийг сонгоно (даалгавар)</option></select></label>
        <label class="full">Богино тайлбар (заавал биш)<input class="input" id="rw-desc" maxlength="200" placeholder="Жишээ: 1 round-д 5 kill (Ace)"></label>
      </div>
      <div class="dim" style="font-size:12px;margin:8px 0">«Анх хүрсэн» нөхцөлд шагнал нэмэгдсэн мөчөөс хойш <b>тоглолтоор</b> авсан BRP л тооцогдоно (админ засвар тооцогдохгүй).</div>
      <button class="btn primary" data-action="rw-create">Нэмэх</button>
    </details>`;
  }
  function render() {
    const u = ui(), me = A.me(), admin = me && me.admin;
    const head = U.Hero({ kicker: 'BERX CS2 CREW ///', title: 'ШАГНАЛ', lead: 'Зорилгоо биелүүлээд шагнал аваарай. Ялагчийг сайт BRP-ийн бодит түүхээс автоматаар тодорхойлно.' });
    if (!A.isLive()) return head + '<div class="card empty-state"><div class="e">🛰️</div>Шагнал зөвхөн сервертэй холбогдсон сайтад харагдана.</div>';
    if (!u.data) { if (!u.loading && !u.error) setTimeout(load, 0); return head + `<div class="card empty-state"><div class="e">${u.error ? '⚠️' : '⏳'}</div>${u.error ? esc(u.error) : 'Ачаалж байна...'}</div>`; }
    const items = u.data.items;
    return head + (admin ? form(u.data.ranks) : '') + (items.length ? `<div class="rw-list">${items.map(it => card(it, admin)).join('')}</div>` : '<div class="card empty-state"><div class="e">🎁</div>Одоогоор шагнал алга.</div>');
  }
  const actions = {
    'rw-create'() {
      const v = (id) => (document.getElementById(id) || {}).value || '';
      const c = v('rw-cond');
      const name = v('rw-skin').trim(), sk = name && skins ? skins.find(x => x.label.toLowerCase() === name.toLowerCase()) : null;
      if (name && !sk) return window.BerxApp.toast('Skin каталогт олдсонгүй — жагсаалтаас сонгоно уу', '⚠️');
      act('rewards.create', { title: v('rw-title'), skinId: sk ? sk.id : null, wear: v('rw-wear'), prize: v('rw-prize'), description: v('rw-desc'), cond: c.startsWith('rank:') ? { type: 'first_rank', rank: c.slice(5) } : { type: 'manual' } }, 'Шагнал нэмэгдлээ');
    },
    'rw-deliver'(el) { const undo = !!el.dataset.undo; window.BerxApp.confirm(undo ? 'Олгоогүй болгох уу?' : 'Шагналыг ялагчид олгосон (Steam trade хийсэн) гэж тэмдэглэх үү?', () => act('rewards.deliver', { id: el.dataset.id, undo }, undo ? 'Буцаагдлаа' : 'Олгосон гэж тэмдэглэлээ')); },
    'rw-close'(el) { act('rewards.close', { id: el.dataset.id, reopen: !!el.dataset.reopen }, el.dataset.reopen ? 'Дахин нээгдлээ' : 'Хаагдлаа'); },
    'rw-delete'(el) { window.BerxApp.confirm('Энэ шагналыг устгах уу?', () => act('rewards.delete', { id: el.dataset.id }, 'Устгагдлаа')); }
  };
  function mount(root) {
    if (ui().at && Date.now() - ui().at > 60e3) load();
    root.querySelectorAll('[data-rw-winner]').forEach(el => el.addEventListener('change', () => {
      if (!el.value) return; const none = el.value === '__none';
      const nick = none ? '' : (A.member(el.value) || {}).nick;
      window.BerxApp.confirm(none ? 'Ялагчийг арилгах уу?' : `${nick}-г ялагчаар сонгох уу?`, () => act('rewards.winner', { id: el.dataset.rwWinner, userId: none ? null : el.value }, 'Ялагч шинэчлэгдлээ'));
    }));
  }
  window.BerxPages.rewards = { render, actions, mount, ui, load };
})();
