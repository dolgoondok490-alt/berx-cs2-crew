/* Highlight — тоглолтын GOTV demo (MatchZy бичсэн, сайтаас татна) + автомат клип (судалгаа, тун удахгүй) */
(function () {
  'use strict';
  const U = window.BerxUI, A = window.BerxAPI;
  const { icon, esc, CardHead } = U;
  const ui = () => (window.BerxApp.ui.highlight ||= { data: null, loading: false, error: null, at: 0 });
  function load() {
    const u = ui(); if (u.loading) return; u.loading = true;
    fetch('api/berx/demos', { credentials: 'same-origin', cache: 'no-store' }).then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; })
      .then(j => { u.data = j; u.error = null; u.at = Date.now(); }).catch(e => { u.error = e.message; })
      .finally(() => { u.loading = false; if (location.hash === '#highlight') window.BerxApp.render(); });
  }
  const mapName = (m) => A.mapInfo(String(m || '').replace(/^de_/, '')).name || m;
  function demoRow(d) {
    const m = d.match;
    return `<div class="hl-row">
      <span class="hl-map" style="${m && A.mapInfo(String(m.map).replace(/^de_/, '')).img ? `--img:url(${A.mapInfo(String(m.map).replace(/^de_/, '')).img})` : ''}"></span>
      <div class="hl-main"><b>${m ? esc(mapName(m.map)) : esc(d.fileName || 'Demo')}</b>
        <span class="dim">${m ? `${m.score[0]} : ${m.score[1]} · ${m.players} тоглогч · ` : ''}${U.fmtDate(m ? m.at : d.at)}</span></div>
      ${m ? `<button class="btn sm" data-action="hl-open" data-id="${esc(m.id)}">Тоглолт</button>` : ''}
      <a class="btn sm primary" href="api/berx/demos/${esc(d.id)}/download" download>⬇ Татах <span class="dim">${(d.size / 1048576).toFixed(1)}MB</span></a>
    </div>`;
  }
  function render() {
    const u = ui();
    const head = U.Hero({ kicker: 'BERX ARENA ///', title: 'HIGHLIGHT', lead: 'Тоглолт бүрийн GOTV demo — татаж аваад CS2 дээр бүх тоглогчийн нүднээс дахин үзээрэй.' });
    if (!A.isLive()) return head + '<div class="card empty-state"><div class="e">🛰️</div>Demo зөвхөн сервертэй холбогдсон сайтад харагдана.</div>';
    if (!u.data) { if (!u.loading && !u.error) setTimeout(load, 0); return head + `<div class="card empty-state"><div class="e">${u.error ? '⚠️' : '⏳'}</div>${u.error ? esc(u.error) : 'Ачаалж байна...'}</div>`; }
    const d = u.data;
    const list = !d.installed ? '<div class="empty-state"><div class="e">🛠️</div>Demo хадгалах сан хараахан тохируулагдаагүй (admin: supabase/012_demos.sql).</div>'
      : d.items.length ? d.items.map(demoRow).join('') : '<div class="empty-state"><div class="e">🎬</div>Demo алга. Competitive / тэмцээний тоглолт дуусах бүрт энд автоматаар нэмэгдэнэ.</div>';
    return head + `
      <div class="card">${CardHead('film', 'Тоглолтын demo', `<span class="dim" style="font-size:11.5px">${d.items ? d.items.length : 0} demo · хамгийн сүүлийн ~800MB хадгална</span>`)}${list}</div>
      <div class="grid cols mt" style="--c:1fr 1fr">
        <div class="card">${CardHead('help', 'Demo-г яаж үзэх вэ?')}
          <ol class="hl-how">
            <li><b>⬇ Татах</b> дараад .zip-ийг задална (дотор нь <code>.dem</code> файл).</li>
            <li><code>.dem</code> файлыг <code>Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\csgo\\</code> хавтсанд хуулна.</li>
            <li>CS2-оо нээгээд console (<code>~</code>) дээр <code>playdemo файлын_нэр</code> гэж бичнэ (.dem-гүйгээр).</li>
            <li><code>Shift + F2</code> — demo-ийн удирдлага (хурдлуулах, round сонгох, тоглогч солих).</li>
          </ol>
          <div class="dim" style="font-size:12px">Клип хийх бол: <b>CS Demo Manager</b> (үнэгүй) программаар demo-г нээж, kill бүрийг харж, видео болгон гаргаж болно.</div>
        </div>
        <div class="card hl-soon-card">${CardHead('zap', 'Автомат клип', '<span class="chip">ТУН УДАХГҮЙ</span>')}
          <p class="dim" style="font-size:13px;line-height:1.6;margin:0">Demo-оос 3K / 4K / ACE зэрэг мөчүүдийг автоматаар олж клип болгох — судалж байна. Видео болгоход CS2 тоглоом + HLAE ажиллах компьютер хэрэгтэй тул эхлээд «шилдэг мөчүүдийн жагсаалт»-аар эхэлнэ.</p>
        </div>
      </div>`;
  }
  const actions = { 'hl-open'(el) { window.BerxPages.matches.openMatch(el.dataset.id); } };
  function mount() { if (ui().at && Date.now() - ui().at > 60e3) load(); }
  window.BerxPages.highlight = { render, actions, mount };
})();
