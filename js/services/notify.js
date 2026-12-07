/* =========================================================
 * BERX APP + УТАСНЫ МЭДЭГДЭЛ (PWA / Web Push) — хөтчийн тал
 *   • sw.js бүртгэнэ, push захиалга үүсгэж/цуцалж сайтад хадгална
 *   • iPhone: Safari → Share → «Add to Home Screen» хийж НҮҮР ДЭЛГЭЦНЭЭС нээсэн үед л мэдэгдэл ажиллана (iOS 16.4+)
 *   • UI: Тохиргоо → «📱 Апп & мэдэгдэл» таб, нүүр хуудасны санал (banner)
 * ========================================================= */
(function () {
  'use strict';
  const nav = navigator;
  const ua = nav.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const isAndroid = /Android/.test(ua);
  // Messenger / Facebook / Instagram / TikTok г.м. апп доторх хөтөч: «Нүүр дэлгэцэнд нэмэх» боломжгүй → жинхэнэ хөтөч рүү гаргана
  const inApp = /FBAN|FBAV|FB_IAB|FBIOS|Messenger|Instagram|Line\/|KAKAOTALK|musical_ly|BytedanceWebview|Snapchat/i.test(ua);
  const isIOSChrome = /CriOS/.test(ua);
  const SITE = 'https://berx-cs2-crew.vercel.app/';
  const siteUrl = () => (/^https:/.test(location.origin) ? location.origin + '/' : SITE);
  const standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || nav.standalone === true;
  const supported = () => 'serviceWorker' in nav && 'PushManager' in window && 'Notification' in window;
  const iosVersion = () => { const m = ua.match(/OS (\d+)_(\d+)/); return m ? +m[1] + +m[2] / 100 : null; };
  const CAT_LABELS = { server: ['🟢 Сервер нээгдэхэд', 'Админ серверийг энгийн тоглолтоор нээхэд'], tournament: ['🏆 Тэмцээн', 'Багт орсон, veto-д таны ээлж, сервер бэлэн, үр дүн'], rank: ['🎖️ Rank ба шагнал', 'Шинэ зэрэглэлд хүрсэн, шагнал хүртсэн'] };

  const st = { ready: false, loading: false, key: null, endpoint: null, subscribed: false, prefs: { server: true, tournament: true, rank: true }, reach: null, installed: true, busy: false, error: null,
    perm: 'Notification' in window ? Notification.permission : 'unsupported', installPrompt: null };
  const rr = () => window.BerxApp && window.BerxApp.render && window.BerxApp.render();
  const toast = (t, i) => window.BerxApp && window.BerxApp.toast(t, i);
  const live = () => window.BerxAPI && window.BerxAPI.isLive && window.BerxAPI.isLive();
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} } };

  async function api(path, opts) {
    const r = await fetch('api/' + path, { credentials: 'same-origin', cache: 'no-store', ...(opts || {}) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j;
  }
  const act = (type, payload) => api('action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, payload }) });
  function keyBytes(b64) { const raw = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4)); return Uint8Array.from(raw, c => c.charCodeAt(0)); }
  const reg = () => (supported() ? nav.serviceWorker.ready : Promise.reject(new Error('unsupported')));

  // Төлөв: VAPID public key + энэ төхөөрөмжийн захиалга + сайт дээрх тохиргоо
  // Нүүр дэлгэцний аппаас нээсэн бол сайтад тэмдэглэнэ (админ «Хэн суулгасан» жагсаалтад харна) — 6 цагт нэг удаа
  const platform = () => /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Бусад';
  function pingApp() {
    const me = window.BerxAPI && window.BerxAPI.me && window.BerxAPI.me(); if (!me || !live() || !standalone()) return;
    const k = 'berx_app_ping_' + me.id; if (Date.now() - (+store.get(k) || 0) < 6 * 36e5) return;
    store.set(k, String(Date.now())); act('push.app_open', { platform: platform() }).catch(() => store.set(k, '0'));
  }
  const adm = { data: null, loading: false, error: null };
  function loadAdmin() {
    if (adm.loading) return; adm.loading = true;
    api('push/admin').then(d => { adm.data = d; adm.error = null; }).catch(e => { adm.error = e.message; }).finally(() => { adm.loading = false; rr(); });
  }
  async function refresh() {
    pingApp();
    const me0 = window.BerxAPI && window.BerxAPI.me && window.BerxAPI.me(); if (me0 && me0.admin && live()) loadAdmin();
    if (st.loading || !live()) return; st.loading = true;
    try {
      const k = await api('push/key'); st.key = k.publicKey || null;
      let sub = null; if (supported()) { const r = await Promise.race([reg(), new Promise(ok => setTimeout(() => ok(null), 4000))]); sub = r ? await r.pushManager.getSubscription() : null; }
      st.endpoint = sub ? sub.endpoint : null;
      const me = await api('push/me' + (st.endpoint ? '?endpoint=' + encodeURIComponent(st.endpoint) : ''));
      st.installed = me.installed !== false; st.subscribed = !!(sub && me.subscribed); st.prefs = me.prefs || st.prefs; st.reach = me.reach || null;
      // Төхөөрөмж дээр захиалга байгаа ч сайтад алга (жишээ нь өөр хэрэглэгчээр нэвтэрсэн) → сайтад дахин бүртгэнэ
      if (sub && !me.subscribed && Notification.permission === 'granted' && st.installed) { await act('push.subscribe', { sub: sub.toJSON(), ua: ua.slice(0, 120) }); st.subscribed = true; }
      st.perm = 'Notification' in window ? Notification.permission : 'unsupported'; st.error = null;
    } catch (e) { st.error = e.message; }
    finally { st.loading = false; st.ready = true; rr(); }
  }

  async function enable() {
    if (st.busy) return; st.busy = true; rr();
    try {
      if (!supported()) throw new Error(isIOS && !standalone() ? 'Эхлээд BERX-ийг нүүр дэлгэц рүү нэмж, тэндээс нээнэ үү' : 'Энэ хөтөч мэдэгдэл дэмжихгүй байна');
      // iOS: зөвшөөрлийг товч дарсан даруйд (өөр await-гүйгээр) асууна
      const perm = await Notification.requestPermission(); st.perm = perm;
      if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Мэдэгдлийг хориглосон байна — утасны Тохиргоо → BERX → Notifications-оос асаана уу' : 'Зөвшөөрөл өгөөгүй');
      if (!st.key) { const k = await api('push/key'); st.key = k.publicKey; }
      if (!st.key) throw new Error('Сайт дээр мэдэгдэл хараахан тохируулаагүй (админ VAPID түлхүүр оруулна)');
      const r = await reg();
      let sub = await r.pushManager.getSubscription();
      if (sub && sub.options && sub.options.applicationServerKey) {
        const cur = btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        if (cur !== st.key) { await sub.unsubscribe(); sub = null; }   // түлхүүр солигдсон
      }
      if (!sub) sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(st.key) });
      const out = await act('push.subscribe', { sub: sub.toJSON(), prefs: st.prefs, ua: ua.slice(0, 120) });
      st.endpoint = sub.endpoint; st.subscribed = true; st.prefs = out.prefs || st.prefs; st.error = null;
      toast('Мэдэгдэл асаалаа 🔔', '✅');
      act('push.test', {}).catch(() => {});
    } catch (e) { st.error = e.message; toast(e.message, '⚠️'); }
    finally { st.busy = false; rr(); refresh(); }
  }
  async function disable() {
    if (st.busy) return; st.busy = true; rr();
    try {
      const r = await reg(); const sub = await r.pushManager.getSubscription();
      if (sub) { await act('push.unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
      st.subscribed = false; st.endpoint = null; toast('Мэдэгдэл унтарлаа', '🔕');
    } catch (e) { toast(e.message, '⚠️'); }
    finally { st.busy = false; rr(); refresh(); }
  }
  async function setPref(cat, on) {
    if (!st.endpoint) return;
    const prev = { ...st.prefs }; st.prefs = { ...st.prefs, [cat]: on }; rr();
    try { const o = await act('push.prefs', { endpoint: st.endpoint, prefs: { [cat]: on } }); st.prefs = o.prefs; } catch (e) { st.prefs = prev; toast(e.message, '⚠️'); }
    rr();
  }

  /* ---------- UI ---------- */
  const esc = (s) => window.BerxUI.esc(s);
  function installHelp() {
    if (standalone()) return `<div class="pn-ok">✅ BERX апп хэлбэрээр нээгдсэн байна</div>`;
    if (isIOS) {
      const v = iosVersion();
      return `<div class="pn-steps">
        <div class="pn-h">iPhone дээр апп болгох <span class="dim" style="font-weight:600">(Safari эсвэл Chrome)</span></div>
        ${v && v < 16.4 ? `<div class="note warn"><span>⚠️ Таны iOS ${String(v).replace('.', '.')} — мэдэгдэлд iOS 16.4+ хэрэгтэй. Тохиргоо → General → Software Update.</span></div>` : ''}
        <ol>
          ${isIOSChrome ? '<li>Хаягийн мөрний баруун талын <b>Share</b> <span class="pn-ico">⬆︎</span> товч</li>' : '<li><b>Share</b> товч <span class="pn-ico">⬆︎</span> дарна (iOS 26: баруун доод <b>⋯</b> → <b>Share</b>)</li>'}
          <li>Доош гүйлгээд <b>«Add to Home Screen»</b> (Нүүр дэлгэцэнд нэмэх) → <b>Add</b></li>
          <li>Нүүр дэлгэц дээрх <b>BERX</b> аппыг нээж <b>нэвтэрнэ</b> (апп тусдаа нэвтрэлттэй)</li>
          <li><b>Тохиргоо → Апп & мэдэгдэл → «Мэдэгдэл асаах»</b></li>
        </ol></div>`;
    }
    if (st.installPrompt) return `<div class="pn-steps"><div class="pn-h">Утсандаа апп болгох</div><button class="btn primary" data-action="pn-install">📲 BERX апп суулгах</button></div>`;
    if (isAndroid) return `<div class="pn-steps"><div class="pn-h">Android дээр апп болгох</div><ol><li>Chrome-ийн баруун дээд <b>⋮</b> цэс</li><li><b>«Install app»</b> эсвэл <b>«Add to Home screen»</b></li></ol></div>`;
    return `<div class="pn-steps"><div class="pn-h">Компьютер дээр</div><div class="dim">Хаягийн мөрний баруун талд байх <b>Install</b> дүрсээр апп болгож болно. Мэдэгдэл компьютер дээр ч ажиллана.</div></div>`;
  }
  // Апп доторх хөтөч (Messenger г.м.) → жинхэнэ хөтөч рүү гаргах заавар (нэвтрэх хуудсанд ч харагдана)
  function inAppBar() {
    if (!inApp || standalone()) return '';
    return `<div class="pn-inapp" role="alert"><div class="pn-ia-t">⚠️ <b>Messenger/Facebook доторх хөтөч</b> — эндээс апп болгох боломжгүй.</div>
      <div class="pn-ia-s">${isIOS ? 'Дээд/доод буланд байх <b>⋯</b> (эсвэл <b>⬆︎</b>) → <b>«Open in Safari»</b> / <b>«Open in browser»</b> дарна.' : 'Баруун дээд <b>⋮</b> → <b>«Open in Chrome»</b> / <b>«Open in browser»</b> дарна.'}</div>
      <button class="btn sm" data-action="pn-copy">📋 Линк хуулах</button><span class="dim pn-ia-s"> → Safari/Chrome-д буулгана</span></div>`;
  }
  // Нэвтрэх хуудас (утсан дээр, апп болгоогүй үед): апп болгоод дотроос нь нэвтрэх нь зөв дараалал
  function loginHint() {
    if (standalone() || !(isIOS || isAndroid)) return inAppBar();
    if (inApp) return inAppBar();
    return `<details class="pn-login"><summary>📱 Утсандаа <b>BERX апп</b> болгох (мэдэгдэл авна)</summary>${installHelp()}<div class="dim" style="font-size:12px;margin-top:6px">Апп болгосны дараа <b>аппаасаа</b> нэвтэрнэ.</div></details>`;
  }
  // Найзаа урих: QR + линк + хуваалцах
  function inviteCard() {
    const url = siteUrl(), qr = url === SITE;
    return `<div class="card pn-card">${window.BerxUI.CardHead('users', 'Найзаа урих')}
      <div class="pn-inv">
        ${qr ? `<img class="pn-qr" src="assets/brand/berx-qr.png" alt="BERX сайтын QR код" width="168" height="168">` : ''}
        <div class="pn-inv-t">
          <div><b>${qr ? 'Утасны камераар QR-ыг уншуулахад' : 'Линкийг утсан дээр нээхэд'}</b> BERX шууд Safari/Chrome дээр нээгдэнэ. Тэндээ <b>Share → Add to Home Screen</b>.</div>
          <div class="pn-url mono">${esc(url.replace(/^https:\/\//, ''))}</div>
          <div class="row wrap"><button class="btn primary sm" data-action="pn-share">📤 Хуваалцах</button><button class="btn sm" data-action="pn-copy">📋 Линк хуулах</button></div>
          <div class="dim" style="font-size:12px">💡 Messenger-ээр явуулсан линк Messenger дотор нээгдвэл <b>⋯ → Open in Safari</b> дарна.</div>
        </div>
      </div></div>`;
  }
  function pushBlock() {
    if (!st.ready) { if (!st.loading) setTimeout(refresh, 0); return '<div class="dim">Ачаалж байна…</div>'; }
    if (!st.installed) return '<div class="note"><span>Мэдэгдэл хараахан идэвхжээгүй (админ Supabase-д 013_push.sql ажиллуулна).</span></div>';
    if (!st.key) return '<div class="note"><span>Мэдэгдэл хараахан тохируулаагүй — админ Vercel-д VAPID түлхүүр оруулна.</span></div>';
    if (isIOS && !standalone()) return '<div class="note"><span>📱 iPhone дээр мэдэгдэл авахын тулд эхлээд дээрх алхмаар апп болгоод, <b>нүүр дэлгэцний BERX аппаас</b> нээнэ үү.</span></div>';
    if (!supported()) return '<div class="note"><span>Энэ хөтөч push мэдэгдэл дэмжихгүй байна.</span></div>';
    if (st.perm === 'denied') return '<div class="note warn"><span>🔕 Мэдэгдлийг хориглосон байна. Утасны <b>Тохиргоо → Notifications → BERX</b> (эсвэл хөтчийн сайтын тохиргоо)-оос зөвшөөрөөд хуудсаа дахин ачаална уу.</span></div>';
    if (!st.subscribed) return `<button class="btn primary lg" data-action="pn-enable" ${st.busy ? 'disabled' : ''}>🔔 Мэдэгдэл асаах</button><div class="dim mt" style="font-size:12.5px">Сервер нээгдэх, тэмцээн, rank ахих үед утсанд тань мэдэгдэл очно.</div>`;
    return `<div class="pn-on">🔔 Энэ төхөөрөмж дээр мэдэгдэл <b>асаалттай</b></div>
      <div class="pn-cats">${Object.entries(CAT_LABELS).map(([k, [t, d]]) => `
        <label class="pn-cat"><input type="checkbox" data-pn-cat="${k}" ${st.prefs[k] ? 'checked' : ''}><span><b>${t}</b><small>${d}</small></span></label>`).join('')}
        <div class="pn-cat static"><span><b>📣 Админы мэдэгдэл</b><small>Админ бүх гишүүнд илгээх (үргэлж асаалттай)</small></span></div>
      </div>
      <div class="row wrap mt"><button class="btn" data-action="pn-test" ${st.busy ? 'disabled' : ''}>Туршилтын мэдэгдэл</button><button class="btn ghost" data-action="pn-disable" ${st.busy ? 'disabled' : ''}>Энэ төхөөрөмж дээр унтраах</button></div>`;
  }
  function adminBlock() {
    const me = window.BerxAPI.me(); if (!me || !me.admin) return '';
    const r = st.reach;
    return `<div class="card pn-card">
      ${window.BerxUI.CardHead('bell', 'Бүх гишүүнд мэдэгдэл илгээх', r ? `<span class="chip">${r.users} хүн · ${r.devices} төхөөрөмж</span>` : '')}
      <div class="pn-form">
        <input class="input" id="pn-title" maxlength="60" placeholder="Гарчиг — жишээ нь: Өнөө орой тэмцээн">
        <textarea class="input" id="pn-body" maxlength="200" rows="3" placeholder="Текст — жишээ нь: 21:00-д BO3. Багаа бүрдүүлээрэй! 🔥"></textarea>
        <div class="row wrap"><select class="input" id="pn-url" style="max-width:220px" aria-label="Дарахад нээгдэх хуудас">
          <option value="#server">Дарахад: SERVER</option><option value="#dashboard">Дарахад: Нүүр</option><option value="#rewards">Дарахад: Шагнал</option><option value="#leaderboard">Дарахад: Leaderboard</option><option value="#matches">Дарахад: Тоглолтын түүх</option><option value="#highlight">Дарахад: Highlight</option></select>
          <button class="btn primary" data-action="pn-broadcast" ${st.busy ? 'disabled' : ''}>📣 Илгээх</button></div>
        <div class="dim" style="font-size:12px">Мэдэгдэл асаасан бүх гишүүний утсанд очно, сайтын 🔔 жагсаалтад ч гарна.</div>
      </div></div>`;
  }
  // Админ: хэн апп суулгасан / мэдэгдэл асаасан
  function installsCard() {
    const me = window.BerxAPI.me(); if (!me || !me.admin) return '';
    const d = adm.data;
    const ago = (t) => (t ? window.BerxUI.timeAgo(t) : '');
    const body = !d ? `<div class="dim">${adm.error ? esc(adm.error) : 'Ачаалж байна…'}</div>` : `
      <div class="pn-sum"><div><b>${d.app}</b><span>/ ${d.total}</span><small>📱 апп суулгасан</small></div><div><b>${d.push}</b><span>/ ${d.total}</span><small>🔔 мэдэгдэл асаасан</small></div></div>
      <div class="pn-list">${d.rows.map(r => `<div class="pn-u ${r.app || r.push ? '' : 'none'}">
        <span class="pn-nick">${esc(r.nick)}</span>
        <span class="pn-tag ${r.app ? 'on' : ''}" title="${r.app ? 'Анх: ' + esc(window.BerxUI.fmtDate(r.app.first)) : 'Аппаас нээж байгаагүй'}">📱 ${r.app ? esc(r.app.platform) + ' · ' + esc(ago(r.app.last)) : '—'}</span>
        <span class="pn-tag ${r.push ? 'on' : ''}">🔔 ${r.push ? (r.push.devices > 1 ? r.push.devices + ' төхөөрөмж' : esc(r.push.platforms.join(', '))) : '—'}</span></div>`).join('')}</div>
      <div class="dim" style="font-size:12px">📱 = нүүр дэлгэцний BERX аппаас нээсэн (сүүлд хэзээ) · 🔔 = мэдэгдэл асаасан</div>`;
    return `<div class="card pn-card pn-wide">${window.BerxUI.CardHead('crew', 'Хэн суулгасан', `<button class="btn sm" data-action="pn-adm-reload">↻</button>`)}${body}</div>`;
  }
  function tab() {
    return `<div class="grid pn-grid">
      <div class="card pn-card">${window.BerxUI.CardHead('bell', 'Апп & мэдэгдэл')}${inAppBar()}${installHelp()}<div class="pn-sep"></div>${pushBlock()}</div>
      ${inviteCard()}
      ${adminBlock()}
      ${installsCard()}
    </div>`;
  }
  // Нүүр хуудасны санал: апп болгоогүй / мэдэгдэл асаагаагүй үед (хаавал 14 хоног харуулахгүй)
  function banner() {
    if (inApp && !standalone()) return inAppBar();
    if (!live() || !st.ready) { if (live() && !st.loading && !st.ready) setTimeout(refresh, 0); return ''; }
    if (!st.installed || !st.key || st.subscribed || st.perm === 'denied') return '';
    const hid = +store.get('berx_pn_hide') || 0; if (Date.now() - hid < 14 * 864e5) return '';
    const txt = isIOS && !standalone() ? 'BERX-ийг iPhone-доо апп болгож, тэмцээн, сервер нээгдэх мэдэгдлийг шууд аваарай.' : 'Мэдэгдэл асаагаад сервер нээгдэх, тэмцээн, rank ахих үед шууд мэдээрэй.';
    return `<div class="pn-banner"><span class="pn-b-ic">📱</span><div class="pn-b-t"><b>Утсан дээрээ BERX</b><span>${txt}</span></div>
      <button class="btn primary sm" data-action="go" data-route="admin" data-tab="push">Тохируулах</button><button class="icon-btn" data-action="pn-hide" aria-label="Хаах">✕</button></div>`;
  }

  const actions = {
    'pn-enable'() { enable(); },
    'pn-disable'() { disable(); },
    'pn-test'() { st.busy = true; rr(); act('push.test', {}).then(() => toast('Илгээлээ — утсаа шалгаарай', '🔔')).catch(e => toast(e.message, '⚠️')).finally(() => { st.busy = false; rr(); }); },
    'pn-copy'() {
      const url = siteUrl();
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('Линк хуулагдлаа: ' + url.replace(/^https:\/\//, ''), '📋'))
        .catch(() => { window.prompt('Линкийг хуулна уу:', url); });
    },
    'pn-share'() {
      const url = siteUrl();
      if (navigator.share) navigator.share({ title: 'BERX CS2 CREW', text: 'BERX-д нэгдээрэй! Утсандаа апп болгоод тэмцээний мэдэгдэл аваарай 🔥', url }).catch(() => {});
      else actions['pn-copy']();
    },
    'pn-adm-reload'() { adm.data = null; loadAdmin(); return true; },
    'pn-hide'() { store.set('berx_pn_hide', String(Date.now())); return true; },
    'pn-install'() { const p = st.installPrompt; if (!p) return; st.installPrompt = null; p.prompt(); p.userChoice.finally(rr); },
    'pn-broadcast'() {
      const v = (id) => (document.getElementById(id) || {}).value || '';
      const title = v('pn-title').trim(), body = v('pn-body').trim(), url = v('pn-url');
      if (title.length < 2 || body.length < 2) return toast('Гарчиг ба текст оруулна уу', '⚠️');
      window.BerxApp.confirm(`«${title}» мэдэгдлийг бүх гишүүнд илгээх үү?`, () => {
        st.busy = true; rr();
        act('push.broadcast', { title, body, url }).then(o => { toast(`Илгээлээ: ${o.sent} төхөөрөмж`, '📣'); ['pn-title', 'pn-body'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; }); })
          .catch(e => toast(e.message, '⚠️')).finally(() => { st.busy = false; rr(); });
      });
    }
  };
  function mount(root) {
    root.querySelectorAll('[data-pn-cat]').forEach(el => el.addEventListener('change', () => setPref(el.dataset.pnCat, el.checked)));
  }

  // sw.js бүртгэх (бүх хуудсанд) + Android/Chrome суулгах санал
  if ('serviceWorker' in nav && /^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(location.href)) {
    window.addEventListener('load', () => nav.serviceWorker.register('sw.js', { scope: './' }).catch(e => console.warn('sw', e.message)));
    nav.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.berxNav) location.hash = e.data.berxNav; });
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); st.installPrompt = e; rr(); });
  window.addEventListener('appinstalled', () => { st.installPrompt = null; toast('BERX апп суулаа 📲', '✅'); rr(); });

  window.BerxNotify = { state: st, refresh, pingApp, enable, disable, setPref, tab, banner, actions, mount, isIOS, standalone, supported, inApp, inAppBar, loginHint };
})();
