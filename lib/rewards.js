/* =========================================================
 * BERX ШАГНАЛ — шагнал / даалгавар (admin нэмнэ), ялагчийг БОДИТ өгөгдлөөс автоматаар тодорхойлно
 * ---------------------------------------------------------
 *  • server_state.id='rewards' (migration хэрэггүй). Анх: «IMMORTAL-д анх хүрсэн 1 хүн → AK-47 | Head Shot (MW)».
 *  • Нөхцөл:
 *      first_rank — шагнал нээгдсэнээс ХОЙШ тоглолтоор (kind='match', admin засвар биш) тухайн зэрэглэлийн хилийг
 *                   анх ДАВСАН хүн (prev < min ≤ new). Аль хэдийн тэр зэрэглэлд хүн байвал ийм шагнал нэмэхгүй.
 *      manual     — admin ялагчийг сонгоно (даалгавар, тэмцээн г.м.).
 *  • Ялагч тодормогц түгжигдэнэ (дараа нь BRP буурсан ч өөрчлөгдөхгүй). Admin «Олгосон» гэж тэмдэглэнэ.
 *  • Skin-ийг Steam trade-ээр admin өөрөө хүлээлгэн өгнө — сайт зөвхөн ялагч, төлөвийг хөтөлнө.
 * ========================================================= */
'use strict';
const crypto = require('crypto');
const db = require('./db');
const ranking = require('./ranking');

const CATALOG = require('../assets/data/skins-catalog.json');   // skin-ий бодит Steam зураг (skin inventory-тай ижил каталог)
const SKINS = new Map(CATALOG.items.filter(x => x.k === 'weapon' || x.k === 'knife' || x.k === 'gloves').map(x => [x.id, x]));
const WEARS = ['Factory New', 'Minimal Wear', 'Field-Tested', 'Well-Worn', 'Battle-Scarred'];
const skinOf = (id) => SKINS.get(String(id || '')) || null;
const skinImg = (sk) => (sk && sk.i ? (/^https?:/.test(sk.i) ? sk.i : CATALOG.meta.cdn + sk.i) + '/360fx360f' : null);
const ID = 'rewards';
const now = () => Date.now();
const STATUSES = ['open', 'won', 'delivered', 'closed'];
const DEFAULT = (at) => ({
  id: crypto.randomUUID(), title: 'IMMORTAL-д анх хүрсэн тоглогч', prize: 'AK-47 | Head Shot (Minimal Wear)', skinId: '7-1221', wear: 'Minimal Wear', description: '',
  cond: { type: 'first_rank', rank: 'immortal' }, status: 'open', winner: null, createdAt: at, createdBy: null, deliveredAt: null
});
const clean = (v, max) => String(v ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

async function read() {
  const row = (await db.select('server_state', { eq: { id: ID }, limit: 1 }))[0];
  if (row && row.data && Array.isArray(row.data.items)) {
    // Өмнөх хувилбарын анхдагч шагнал: бодит зураг нэмж, урт тайлбарыг хасна
    for (const it of row.data.items) if (!it.skinId && it.prize === 'AK-47 | Head Shot (Minimal Wear)') { it.skinId = '7-1221'; it.wear = 'Minimal Wear'; if (/^BERX чансаанд IMMORTAL/.test(it.description || '')) it.description = ''; }
    return row.data;
  }
  const d = { items: [DEFAULT(now())] };          // анх удаа: IMMORTAL → AK-47 Head Shot
  await write(d);
  return d;
}
async function write(d) { await db.upsert('server_state', { id: ID, data: { items: d.items }, updated_at: now() }, ['id']); }

// first_rank: шагнал нээгдсэнээс хойш тоглолтоор анх хүрсэн хүн (ledger-ийн хамгийн эрт мөр)
async function firstToRank(rank, since) {
  const r = ranking.RANKS.find(x => x.id === rank); if (!r) return null;
  // Хил ДАВСАН мөр (prev < min ≤ new): тоглолтоор тухайн зэрэглэлд «хүрсэн» мөч
  const rows = await db.select('berx_rating_changes', { eq: { kind: 'match' }, gte: { new_brp: r.min, created_at: since }, order: 'created_at.asc', limit: 50,
    columns: 'user_id,prev_brp,new_brp,created_at' }).catch(() => []);
  return rows.find(x => x.prev_brp < r.min) || null;
}
// Нээлттэй шагнал бүрийн ялагчийг шалгаж, олдвол түгжинэ
async function evaluate(d) {
  if (!d) d = await read();
  let changed = false; const won = [];
  for (const it of d.items) {
    if (it.status !== 'open' || !it.cond || it.cond.type !== 'first_rank') continue;
    const hit = await firstToRank(it.cond.rank, it.createdAt);
    if (!hit) continue;
    const u = (await db.select('users', { eq: { id: hit.user_id }, limit: 1, columns: 'id,nick' }))[0];
    it.winner = { userId: hit.user_id, nick: u ? u.nick : '—', at: hit.created_at, brp: hit.new_brp, auto: true };
    it.status = 'won'; changed = true; won.push(it);
  }
  if (changed) { await write(d); for (const it of won) await require('./push').events.rewardWon(it.winner.userId, it.title, it.prize); }
  return d;
}
function pub(it, me) {
  const rank = it.cond && it.cond.type === 'first_rank' ? ranking.RANKS.find(r => r.id === it.cond.rank) : null;
  const sk = skinOf(it.skinId);
  return { id: it.id, title: it.title, prize: it.prize, description: it.description, status: it.status,
    skin: sk ? { id: sk.id, weapon: sk.wn, name: sk.n, rarity: sk.r, color: sk.rc, image: skinImg(sk), wear: it.wear || null } : null, createdAt: it.createdAt, deliveredAt: it.deliveredAt || null,
    cond: it.cond ? { type: it.cond.type, rank: rank ? rank.id : null, rankName: rank ? rank.name : null, min: rank ? rank.min : null } : null,
    winner: it.winner ? { userId: it.winner.userId, nick: it.winner.nick, at: it.winner.at, brp: it.winner.brp ?? null, auto: !!it.winner.auto, me: !!me && it.winner.userId === me.id } : null };
}
async function list(me) {
  const d = await evaluate(await read());
  return { items: d.items.slice().sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.createdAt - a.createdAt).map(it => pub(it, me)), ranks: ranking.RANKS.map(r => ({ id: r.id, name: r.name, min: r.min })) };
}

const needAdmin = (me) => { if (!me.is_admin) throw new Error('Admin эрх хэрэгтэй'); };
async function mutate(id, fn) {
  const d = await read(); const it = d.items.find(x => x.id === id);
  if (!it) throw new Error('Шагнал олдсонгүй');
  fn(it, d); await write(d);
}
const ACTIONS = {
  async 'rewards.create'(me, p) {
    needAdmin(me);
    const sk = p.skinId ? skinOf(p.skinId) : null;
    if (p.skinId && !sk) throw new Error('Skin каталогт олдсонгүй');
    const wear = sk && WEARS.includes(p.wear) ? p.wear : null;
    const title = clean(p.title, 80), description = clean(p.description, 200);
    const prize = sk ? `${sk.wn} | ${sk.n}${wear ? ` (${wear})` : ''}` : clean(p.prize, 80);
    if (title.length < 3 || prize.length < 2) throw new Error('Гарчиг (3+) ба шагнал (skin эсвэл 2+ тэмдэгт) оруулна уу');
    const cond = p.cond && p.cond.type === 'first_rank' ? { type: 'first_rank', rank: String(p.cond.rank) } : { type: 'manual' };
    if (cond.type === 'first_rank') {
      const r = ranking.RANKS.find(x => x.id === cond.rank); if (!r) throw new Error('Зэрэглэл буруу');
      // Аль хэдийн тэр зэрэглэлд байгаа тоглогч байвал «анх хүрэх» уралдаан утгагүй — өндөр зэрэглэл сонгоно
      const already = await db.select('berx_ratings', { gte: { brp: r.min }, columns: 'user_id,brp' }).catch(() => []);
      if (already.length) { const us = await db.select('users', { in: { id: already.map(x => x.user_id) }, columns: 'id,nick' }).catch(() => []);
        throw new Error(`${us.map(u => u.nick).join(', ') || already.length + ' тоглогч'} аль хэдийн ${r.name} — өндөр зэрэглэл эсвэл «Админ сонгоно» нөхцөл сонгоно уу`); }
    }
    const d = await read();
    if (d.items.length >= 50) throw new Error('Хэт олон шагнал (50)');
    d.items.push({ id: crypto.randomUUID(), title, prize, skinId: sk ? sk.id : null, wear, description, cond, status: 'open', winner: null, createdAt: now(), createdBy: me.id, deliveredAt: null });
    await write(d);
  },
  // Гараар ялагч сонгох (manual) / буруу автомат ялагчийг засах
  async 'rewards.winner'(me, p) {
    needAdmin(me);
    let u = null;
    if (p.userId) { u = (await db.select('users', { eq: { id: String(p.userId) }, limit: 1, columns: 'id,nick' }))[0]; if (!u) throw new Error('Хэрэглэгч олдсонгүй'); }
    let item = null;
    await mutate(String(p.id), (it) => {
      if (it.status === 'delivered') throw new Error('Аль хэдийн олгосон шагнал');
      it.winner = u ? { userId: u.id, nick: u.nick, at: now(), brp: null, auto: false, by: me.id } : null;
      it.status = u ? 'won' : 'open'; item = it;
    });
    if (u) await require('./push').events.rewardWon(u.id, item.title, item.prize);
  },
  async 'rewards.deliver'(me, p) {
    needAdmin(me);
    let item = null;
    await mutate(String(p.id), (it) => { if (!it.winner) throw new Error('Ялагч тодроогүй'); it.status = p.undo ? 'won' : 'delivered'; it.deliveredAt = p.undo ? null : now(); item = it; });
    if (!p.undo) await require('./push').events.rewardDelivered(item.winner.userId, item.prize);
  },
  async 'rewards.close'(me, p) {
    needAdmin(me);
    await mutate(String(p.id), (it) => { if (it.status === 'delivered') throw new Error('Олгосон шагналыг хаах боломжгүй'); it.status = p.reopen ? (it.winner ? 'won' : 'open') : 'closed'; });
  },
  async 'rewards.delete'(me, p) {
    needAdmin(me);
    const d = await read(); const i = d.items.findIndex(x => x.id === String(p.id));
    if (i < 0) throw new Error('Шагнал олдсонгүй');
    if (d.items[i].status === 'delivered') throw new Error('Олгосон шагналыг устгах боломжгүй (түүх)');
    d.items.splice(i, 1); await write(d);
  }
};
async function handle(req, res, p, { send, me }) {
  if (!me) return send(res, 401, { error: 'Нэвтрэх шаардлагатай' });
  if (p === '/berx/rewards' && req.method === 'GET') return send(res, 200, await list(me));
  return send(res, 404, { error: 'Олдсонгүй' });
}
module.exports = { handle, ACTIONS, list, evaluate, firstToRank, DEFAULT, WEARS };
