/* =========================================================
 * BERX PUSH — утасны мэдэгдэл (PWA + Web Push)
 *   • berx_push_subs (013): төхөөрөмж бүрийн захиалга (endpoint + түлхүүр) + ангиллын тохиргоо
 *   • Ангилал: server (сервер нээгдсэн) · tournament (баг, veto ээлж, сервер бэлэн, үр дүн) · rank (rank ахих, шагнал)
 *     admin-ы гараар илгээх мэдэгдэл ангилалгүй — захиалсан бүх хүнд очно.
 *   • VAPID түлхүүр байхгүй / хүснэгт алга → мэдэгдэл чимээгүй алгасна (сайт хэвийн ажиллана).
 *   • Илгээлт хэзээ ч үндсэн үйлдлийг унагахгүй (бүх алдааг залгина).
 * ========================================================= */
'use strict';
const crypto = require('crypto');
const db = require('./db');
const wp = require('./webpush');

const TABLE = 'berx_push_subs';
const CATS = ['server', 'tournament', 'rank'];
const DEFAULT_PREFS = { server: true, tournament: true, rank: true };
const now = () => Date.now();
const vapid = () => wp.vapidFromEnv();
const idOf = (endpoint) => crypto.createHash('sha256').update(String(endpoint)).digest('hex').slice(0, 40);
const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const cleanPrefs = (p) => Object.fromEntries(CATS.map(c => [c, !p || p[c] !== false]));
// Push service-ийн endpoint: зөвхөн https (Apple / Google / Mozilla / Microsoft г.м.). Тестэд 127.0.0.1.
function validEndpoint(e) {
  e = String(e || '');
  if (e.length > 1000) return false;
  try { const u = new URL(e); return u.protocol === 'https:' || (process.env.PUSH_ALLOW_HTTP === '1' && u.protocol === 'http:' && u.hostname === '127.0.0.1'); } catch { return false; }
}
const validKey = (s, min, max) => typeof s === 'string' && /^[A-Za-z0-9_-]+=*$/.test(s) && s.length >= min && s.length <= max;

async function subsFor({ userIds = null, cat = null } = {}) {
  let rows;
  try { rows = userIds ? (userIds.length ? await db.select(TABLE, { in: { user_id: userIds } }) : []) : await db.select(TABLE, {}); }
  catch (e) { return []; }                       // 013 ажиллаагүй
  return rows.filter(r => !cat || cleanPrefs(r.prefs)[cat]);
}

// Мэдэгдэл илгээх: { title, body, url, tag } → тухайн хэрэглэгчдийн (эсвэл бүгдийн) төхөөрөмж рүү
async function sendTo(target, msg, { cat = null, exceptUserId = null } = {}) {
  const v = vapid(); if (!v) return { sent: 0, skipped: 'no-vapid' };
  let subs = await subsFor({ userIds: target === 'all' ? null : [...new Set(target)].filter(Boolean), cat });
  if (exceptUserId) subs = subs.filter(s => s.user_id !== exceptUserId);
  if (!subs.length) return { sent: 0 };
  const payload = JSON.stringify({ title: clean(msg.title, 80) || 'BERX', body: clean(msg.body, 240), url: /^#[\w-]{1,40}$/.test(msg.url || '') ? msg.url : '#dashboard',
    tag: clean(msg.tag || '', 40) || undefined, at: now() });
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      const r = await wp.send(s, payload, v, { ttl: msg.ttl || 6 * 3600, urgency: msg.urgency || 'normal', topic: msg.tag || null });
      if (r.status === 404 || r.status === 410) { await db.remove(TABLE, { id: s.id }).catch(() => {}); return; }   // төхөөрөмж захиалгаа цуцалсан
      if (r.status >= 200 && r.status < 300) { sent++; if (!s.last_ok_at || now() - +s.last_ok_at > 36e5) await db.update(TABLE, { id: s.id }, { last_ok_at: now(), fails: 0 }).catch(() => {}); return; }
      const fails = (+s.fails || 0) + 1;
      if (fails >= 10) await db.remove(TABLE, { id: s.id }).catch(() => {}); else await db.update(TABLE, { id: s.id }, { fails }).catch(() => {});
      console.warn('push', r.status, new URL(s.endpoint).host);
    } catch (e) { console.warn('push failed', e.message); }
  }));
  return { sent, total: subs.length };
}
// Үндсэн үйлдлийг хэзээ ч унагахгүй
const safe = (p) => Promise.resolve(p).catch(e => { console.warn('push event', e.message); return null; });

/* ---------- Үйл явдлууд (бусад модулиас дуудна) ---------- */
const MODE_TXT = { casual: 'Энгийн тоглолт', tournament: 'BERX TOURNAMENT' };
const events = {
  // Админ серверийг хаалттай → нээлттэй болгосон
  serverOpened: (mode, actorId) => safe(sendTo('all', { title: '🟢 BERX сервер нээгдлээ', body: `${MODE_TXT[mode] || mode} — одоо орж тоглоорой!`, url: '#server', tag: 'server-open' }, { cat: 'server', exceptUserId: actorId })),
  // Veto эхэлсэн: багийн гишүүд бүгд + эхний ээлжийн ахлагч
  teamsLocked: (roster, names) => safe(Promise.all(['team1', 'team2'].map(k => sendTo((roster[k] || []).map(p => p.userId),
    { title: '🏆 BERX TOURNAMENT', body: `Та ${names[k]}-д орлоо (${names.team1} vs ${names.team2}). Map veto эхэллээ.`, url: '#server', tag: 'tour-team' }, { cat: 'tournament' })))),
  vetoTurn: (userId, teamName, act) => safe(sendTo([userId], { title: '🗺️ Таны ээлж', body: `${teamName}: map ${act === 'pick' ? 'сонгох (PICK)' : 'хасах (BAN)'} ээлж ирлээ.`, url: '#server', tag: 'tour-veto', urgency: 'high', ttl: 600 }, { cat: 'tournament' })),
  vetoDone: (roster, maps) => safe(sendTo([...(roster.team1 || []), ...(roster.team2 || [])].map(p => p.userId),
    { title: '✅ Map veto дууслаа', body: `Map: ${maps.map(m => m.map[0].toUpperCase() + m.map.slice(1)).join(', ')}. Admin серверийг бэлдэхийг хүлээнэ үү.`, url: '#server', tag: 'tour-veto' }, { cat: 'tournament' })),
  seriesReady: (roster) => safe(sendTo([...(roster.team1 || []), ...(roster.team2 || [])].map(p => p.userId),
    { title: '🔥 Сервер бэлэн боллоо', body: 'Тэмцээний сервер нээгдлээ — одоо орно уу!', url: '#server', tag: 'tour-ready', urgency: 'high', ttl: 1800 }, { cat: 'tournament' })),
  // «Team X win 2-1 · Mirage 13-9, Inferno 7-13, Ancient 13-11» (map бүрийн оноо: ялагч багийн талаас)
  seriesResult: (roster, winnerName, s1, s2, results = [], winner = 'team1') => safe(sendTo([...(roster.team1 || []), ...(roster.team2 || [])].map(p => p.userId),
    { title: '🏁 Тэмцээн дууслаа', body: `${winnerName} win ${Math.max(s1, s2)}-${Math.min(s1, s2)}` + (results.length ? ' · ' + results.map(r => `${r.map[0].toUpperCase() + r.map.slice(1)} ${winner === 'team2' ? r.score2 + '-' + r.score1 : r.score1 + '-' + r.score2}`).join(', ') : ''),
      url: '#matches', tag: 'tour-result' }, { cat: 'tournament' })),
  rankUp: (userId, rankName, brp) => safe(sendTo([userId], { title: `🎖️ ${rankName} боллоо!`, body: `Баяр хүргэе! Таны BRP ${brp} — шинэ зэрэглэлд хүрлээ.`, url: '#dashboard', tag: 'rank-up' }, { cat: 'rank' })),
  rewardWon: (userId, title, prize) => safe(sendTo([userId], { title: '🎁 Та шагнал хүртлээ!', body: `${title}: ${prize}`, url: '#rewards', tag: 'reward' }, { cat: 'rank' })),
  rewardDelivered: (userId, prize) => safe(sendTo([userId], { title: '🎁 Шагнал олгогдлоо', body: `${prize} — таны Steam рүү илгээгдлээ.`, url: '#rewards', tag: 'reward' }, { cat: 'rank' }))
};

// Тоглолтын дараа: rank ахисан тоглогчдод мэдэгдэнэ (ledger-ийн prev/new BRP-ээр)
async function afterRating(matchId) {
  const ranking = require('./ranking');
  const rows = await db.select('berx_rating_changes', { eq: { match_id: matchId, kind: 'match' }, columns: 'user_id,prev_brp,new_brp' }).catch(() => []);
  await Promise.all(rows.filter(r => ranking.rankOf(+r.new_brp).min > ranking.rankOf(+r.prev_brp).min)
    .map(r => events.rankUp(r.user_id, ranking.rankOf(+r.new_brp).name, Math.round(+r.new_brp))));
}

/* ---------- Апп суулгасан гишүүд (админд харуулна) ----------
 * Гишүүн нүүр дэлгэцний BERX аппаас (standalone) нээх бүрт (6 цагт ≤1) client «push.app_open» илгээнэ.
 * server_state.id='app_installs' (migration хэрэггүй): { users: { [userId]: { first, last, platform } } }
 * Төхөөрөмжийн төрлөөс өөр мэдээлэл (UA, IP г.м.) хадгалахгүй. */
const APP_ID = 'app_installs';
const PLATFORMS = ['iPhone', 'iPad', 'Android', 'Windows', 'Mac', 'Linux', 'Бусад'];
function platformOf(ua) {
  ua = String(ua || '');
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Бусад';
}
async function readApps() {
  const row = (await db.select('server_state', { eq: { id: APP_ID }, limit: 1 }).catch(() => []))[0];
  const u = row && row.data && row.data.users && typeof row.data.users === 'object' ? row.data.users : {};
  return { users: u };
}
async function adminView() {
  const [users, apps, subs] = await Promise.all([db.select('users', { columns: 'id,nick,avatar,avatar_v,steam_id' }), readApps(), db.select(TABLE, { columns: 'user_id,ua,created_at,last_ok_at' }).catch(() => null)]);
  const byU = {}; for (const s of subs || []) (byU[s.user_id] ||= []).push(s);
  const rows = users.map(u => {
    const a = apps.users[u.id] || null, ss = byU[u.id] || [];
    return { userId: u.id, nick: u.nick, app: a ? { first: +a.first || null, last: +a.last || null, platform: PLATFORMS.includes(a.platform) ? a.platform : 'Бусад' } : null,
      push: ss.length ? { devices: ss.length, platforms: [...new Set(ss.map(s => platformOf(s.ua)))], since: Math.min(...ss.map(s => +s.created_at || now())) } : null };
  }).sort((x, y) => (!!y.push - !!x.push) || (!!y.app - !!x.app) || ((y.app && y.app.last || 0) - (x.app && x.app.last || 0)) || String(x.nick).localeCompare(String(y.nick)));
  return { installed: subs !== null, total: rows.length, app: rows.filter(r => r.app).length, push: rows.filter(r => r.push).length, rows };
}

/* ---------- API ---------- */
const needAdmin = (me) => { if (!me.is_admin) throw new Error('Admin эрх хэрэгтэй'); };
const lastBroadcast = { at: 0 };
const ACTIONS = {
  async 'push.subscribe'(me, p) {
    const s = p.sub || {}, k = s.keys || {};
    if (!validEndpoint(s.endpoint)) throw new Error('Push endpoint буруу');
    if (!validKey(k.p256dh, 80, 100) || !validKey(k.auth, 16, 32)) throw new Error('Push түлхүүр буруу');
    if (wp.unb64u(k.p256dh).length !== 65) throw new Error('Push түлхүүр буруу');
    const id = idOf(s.endpoint);
    const [old] = await db.select(TABLE, { eq: { id }, limit: 1 });
    await db.upsert(TABLE, { id, user_id: me.id, endpoint: s.endpoint, p256dh: k.p256dh, auth: k.auth, prefs: cleanPrefs(p.prefs || (old && old.prefs) || DEFAULT_PREFS),
      ua: clean(p.ua, 120), created_at: old ? +old.created_at : now(), last_ok_at: old ? old.last_ok_at : null, fails: 0 }, ['id']);
    // Нэг хэрэглэгч хэт олон төхөөрөмж (хуучин захиалгууд) → хамгийн хуучныг хасна
    const mine = (await db.select(TABLE, { eq: { user_id: me.id }, columns: 'id,created_at' })).sort((a, b) => +b.created_at - +a.created_at);
    for (const x of mine.slice(8)) await db.remove(TABLE, { id: x.id });
    return { subscribed: true, prefs: cleanPrefs(p.prefs || (old && old.prefs) || DEFAULT_PREFS) };
  },
  // Нүүр дэлгэцний аппаас нээгдсэн (client 6 цагт нэг удаа илгээнэ)
  async 'push.app_open'(me, p) {
    const platform = PLATFORMS.includes(p.platform) ? p.platform : 'Бусад';
    const d = await readApps(); const cur = d.users[me.id];
    if (cur && now() - (+cur.last || 0) < 36e5 && cur.platform === platform) return { ok: true };
    d.users[me.id] = { first: cur ? +cur.first || now() : now(), last: now(), platform };
    await db.upsert('server_state', { id: APP_ID, data: { users: d.users }, updated_at: now() }, ['id']);
    return { ok: true };
  },
  async 'push.unsubscribe'(me, p) {
    if (!validEndpoint(p.endpoint)) return { subscribed: false };
    await db.remove(TABLE, { id: idOf(p.endpoint), user_id: me.id });
    return { subscribed: false };
  },
  async 'push.prefs'(me, p) {
    const id = idOf(p.endpoint || '');
    const [row] = await db.select(TABLE, { eq: { id, user_id: me.id }, limit: 1 });
    if (!row) throw new Error('Энэ төхөөрөмж дээр мэдэгдэл асаагаагүй байна');
    const prefs = cleanPrefs({ ...cleanPrefs(row.prefs), ...(p.prefs || {}) });
    await db.update(TABLE, { id }, { prefs });
    return { prefs };
  },
  async 'push.test'(me) {
    if (!vapid()) throw new Error('Мэдэгдэл тохируулаагүй (VAPID түлхүүр алга)');
    const r = await sendTo([me.id], { title: '🔔 BERX туршилт', body: 'Мэдэгдэл ажиллаж байна!', url: '#dashboard', tag: 'test' });
    if (!r.sent) throw new Error('Илгээгдсэнгүй — энэ төхөөрөмж дээр мэдэгдлээ дахин асаана уу');
    return { sent: r.sent };
  },
  // Admin: бүх гишүүнд гараар («Өнөө орой 9-д тэмцээн» г.м.)
  async 'push.broadcast'(me, p) {
    needAdmin(me);
    if (!vapid()) throw new Error('Мэдэгдэл тохируулаагүй (VAPID түлхүүр алга)');
    const title = clean(p.title, 60), body = clean(p.body, 200);
    if (title.length < 2 || body.length < 2) throw new Error('Гарчиг ба текст оруулна уу');
    if (now() - lastBroadcast.at < 30e3) throw new Error('Хэт ойрхон — 30 секунд хүлээнэ үү');
    lastBroadcast.at = now();
    const url = ['#server', '#dashboard', '#rewards', '#matches', '#leaderboard', '#highlight'].includes(p.url) ? p.url : '#dashboard';
    const r = await sendTo('all', { title: '📣 ' + title, body, url, tag: 'admin-' + now() });
    await db.insert('notifications', { id: crypto.randomUUID(), text: clean(`📣 ${title}: ${body}`, 200), icon: '📣', link: url.slice(1), created_at: now() }).catch(() => {});
    return { sent: r.sent || 0, total: r.total || 0 };
  }
};
async function handle(req, res, p, { send, me }) {
  if (p === '/push/key') return send(res, 200, { publicKey: vapid() ? vapid().publicKey : null });
  if (!me) return send(res, 401, { error: 'Нэвтрэх шаардлагатай' });
  if (p === '/push/admin' && req.method === 'GET') {
    if (!me.is_admin) return send(res, 403, { error: 'Admin эрх хэрэгтэй' });
    return send(res, 200, await adminView());
  }
  if (p === '/push/me' && req.method === 'GET') {
    const u = new URL(req.url, 'http://x'); const ep = u.searchParams.get('endpoint') || '';
    const rows = await db.select(TABLE, { eq: { user_id: me.id }, columns: 'id,prefs' }).catch(() => null);
    if (!rows) return send(res, 200, { installed: false, devices: 0, subscribed: false, prefs: DEFAULT_PREFS });
    const mine = ep ? rows.find(r => r.id === idOf(ep)) : null;
    const total = me.is_admin ? (await db.select(TABLE, { columns: 'user_id' }).catch(() => [])) : null;
    return send(res, 200, { installed: true, devices: rows.length, subscribed: !!mine, prefs: mine ? cleanPrefs(mine.prefs) : DEFAULT_PREFS,
      reach: total ? { devices: total.length, users: new Set(total.map(r => r.user_id)).size } : undefined });
  }
  return send(res, 404, { error: 'Олдсонгүй' });
}
module.exports = { handle, ACTIONS, events, afterRating, sendTo, idOf, cleanPrefs, CATS, platformOf, adminView };
