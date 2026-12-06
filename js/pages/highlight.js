/* Highlight — тун удахгүй (тоглолтын шилдэг мөчүүд) */
(function () {
  'use strict';
  const U = window.BerxUI;
  function render() {
    return U.Hero({ kicker: 'BERX ARENA ///', title: 'HIGHLIGHT', lead: 'Тоглолтын шилдэг мөчүүд.' }) + `
      <div class="card empty-state hl-soon">
        <div class="e">${U.icon('film')}</div>
        <div class="display" style="font-size:30px;font-style:italic">ТУН УДАХГҮЙ</div>
        <div class="dim" style="margin-top:8px">Энэ хэсэг хөгжүүлэлтийн шатандаа байна.</div>
      </div>`;
  }
  window.BerxPages.highlight = { render, actions: {} };
})();
