/* =========================================================
 * BERX DEMO — тоглолтын GOTV demo (MatchZy) → Supabase Storage → гишүүд татна
 * ---------------------------------------------------------
 *  • MatchZy map дуусахад demo-г zip болгож agent руу (127.0.0.1) илгээнэ (matchzy_demo_upload_url).
 *  • Agent сайтаас НЭГ УДААГИЙН signed upload URL авч, файлыг Supabase Storage руу ШУУД хуулна
 *    (Vercel-ийн 4.5MB хязгаарыг тойрно; Supabase нууц түлхүүр agent-д хэзээ ч очихгүй).
 *  • Bucket private; гишүүн татахад 10 минутын signed URL руу redirect.
 *  • Үнэгүй хязгаарт багтаах: нэг файл ≤ 50MB, нийт ≤ 800MB / 40 файл — хуучныг автоматаар устгана.
 *  • Хүснэгт berx_demos + bucket berx-demos (012_demos.sql).
 * ========================================================= */
'use strict';
const crypto = require('crypto');
const db = require('./db');

const BUCKET = 'berx-demos';
const MAX_BYTES = 50 * 1024 * 1024, KEEP_BYTES = 800 * 1024 * 1024, KEEP_MAX = +process.env.DEMO_KEEP_MAX || 40;   // (тест: DEMO_KEEP_MAX)
const now = () => Date.now();
const SB = () => db.SUPABASE_URL;
async function storage(pathname, opts = {}) {
  const r = await fetch(SB() + '/storage/v1' + pathname, { ...opts, headers: { ...db.authHeaders(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) } });
  const text = await r.text(); let j = null; try { j = text ? JSON.parse(text) : null; } catch (e) { j = null; }
  if (!r.ok) throw new Error(`Storage ${r.status}: ${(j && (j.message || j.error)) || text.slice(0, 120)}`);
  return { r, j };
}
const MATCH = /^\d{1,12}$/, FILE = /^[\w.\-]{1,120}$/;
function cleanMeta(b) {
  if (!b || !MATCH.test(String(b.matchId || '')) || !/^\d$/.test(String(b.mapNumber ?? ''))) throw new Error('matchId/mapNumber буруу');
  const fileName = String(b.fileName || '').replace(/[^\w.\-]/g, '_').slice(0, 120);
  const size = Number(b.size);
  if (!FILE.test(fileName) || !Number.isFinite(size) || size <= 0) throw new Error('Файлын мэдээлэл буруу');
  return { matchId: String(b.matchId), mapNumber: +b.mapNumber, fileName, size };
}

// Agent: upload URL авах
async function sign(b) {
  const m = cleanMeta(b);
  if (m.size > MAX_BYTES) { const e = new Error(`Demo хэт том (${(m.size / 1048576).toFixed(1)}MB > 50MB) — серверийн MatchZy хавтсанд хадгалагдсан хэвээр`); e.status = 413; throw e; }
  const path = `${m.matchId}_${m.mapNumber}_${now()}.zip`;
  const { j } = await storage(`/object/upload/sign/${BUCKET}/${path}`, { method: 'POST', body: '{}' });
  if (!j || !j.url) throw new Error('Storage upload URL ирсэнгүй');
  return { path, uploadUrl: SB() + '/storage/v1' + j.url };
}
// Agent: хуулж дууссан → шалгаад бүртгэнэ, хуучныг устгана
async function done(b) {
  const m = cleanMeta(b);
  const path = String(b.path || '');
  if (!new RegExp(`^${m.matchId}_${m.mapNumber}_\\d{10,16}\\.zip$`).test(path)) throw new Error('path буруу');
  const head = await fetch(`${SB()}/storage/v1/object/authenticated/${BUCKET}/${path}`, { method: 'HEAD', headers: db.authHeaders() });
  if (!head.ok) throw new Error('Storage-д файл олдсонгүй (' + head.status + ')');
  const size = +head.headers.get('content-length') || m.size;
  const ref = `matchzy:${m.matchId}:${m.mapNumber}`;
  const match = (await db.select('berx_matches', { eq: { external_ref: ref }, limit: 1, columns: 'id' }).catch(() => []))[0];
  const row = { id: crypto.randomUUID(), ref, match_id: match ? match.id : null, path, file_name: m.fileName, size, created_at: now() };
  await db.insert('berx_demos', row);
  await prune().catch(() => {});
  return row;
}
async function prune() {
  const all = await db.select('berx_demos', { order: 'created_at.desc', limit: 500, columns: 'id,path,size,created_at' });
  let total = 0; const drop = [];
  all.forEach((d, i) => { total += +d.size || 0; if (i >= KEEP_MAX || total > KEEP_BYTES) drop.push(d); });
  if (!drop.length) return 0;
  await storage(`/object/${BUCKET}`, { method: 'DELETE', body: JSON.stringify({ prefixes: drop.map(d => d.path) }) });
  for (const d of drop) await db.remove('berx_demos', { id: d.id });
  return drop.length;
}
// Тоглолтын дэлгэрэнгүйд: тухайн тоглолтын demo
async function forRefs(refs) {
  if (!refs.length) return {};
  const rows = await db.select('berx_demos', { in: { ref: refs }, columns: 'id,ref,size,created_at' }).catch(() => []);
  return Object.fromEntries(rows.map(d => [d.ref, { id: d.id, size: +d.size, at: d.created_at }]));
}
async function list() {
  const rows = await db.select('berx_demos', { order: 'created_at.desc', limit: 40, columns: 'id,ref,match_id,file_name,size,created_at' }).catch(() => null);
  if (!rows) return { items: [], installed: false };
  const refs = rows.map(d => d.ref);
  const ms = refs.length ? await db.select('berx_matches', { in: { external_ref: refs }, columns: 'id,external_ref,map,score_ct,score_t,started_at,mode,match_type,player_count' }).catch(() => []) : [];
  const byRef = Object.fromEntries(ms.map(m => [m.external_ref, m]));
  return { installed: true, items: rows.map(d => { const m = byRef[d.ref]; return { id: d.id, size: +d.size, at: d.created_at, fileName: d.file_name,
    match: m ? { id: m.id, map: m.map, score: [m.score_ct, m.score_t], at: m.started_at, type: m.match_type, players: m.player_count } : null }; }) };
}
async function downloadUrl(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const d = (await db.select('berx_demos', { eq: { id }, limit: 1 }))[0]; if (!d) return null;
  const { j } = await storage(`/object/sign/${BUCKET}/${d.path}`, { method: 'POST', body: JSON.stringify({ expiresIn: 600 }) });
  return j && j.signedURL ? SB() + '/storage/v1' + j.signedURL + (j.signedURL.includes('download=') ? '' : `&download=${encodeURIComponent(d.file_name || 'demo.zip')}`) : null;
}
// /api/berx/demos (гишүүд), /api/server/agent/demo/* (agent)
async function handle(req, res, p, { send, readBody, me, agentAuthorized }) {
  if (p.startsWith('/server/agent/demo/')) {
    if (!agentAuthorized(req)) return send(res, 401, { error: 'agent unauthorized' });
    try {
      if (p === '/server/agent/demo/sign' && req.method === 'POST') return send(res, 200, await sign(await readBody(req)));
      if (p === '/server/agent/demo/done' && req.method === 'POST') return send(res, 200, { ok: true, id: (await done(await readBody(req))).id });
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    return send(res, 404, { error: 'not found' });
  }
  if (!me) return send(res, 401, { error: 'Нэвтрэх шаардлагатай' });
  if (p === '/berx/demos' && req.method === 'GET') return send(res, 200, await list());
  const m = p.match(/^\/berx\/demos\/([0-9a-f-]{36})\/download$/);
  if (m && req.method === 'GET') {
    const url = await downloadUrl(m[1]).catch(() => null);
    if (!url) return send(res, 404, { error: 'Demo олдсонгүй (хуучин demo автоматаар устдаг)' });
    res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' }); return res.end();
  }
  return send(res, 404, { error: 'Олдсонгүй' });
}
module.exports = { handle, forRefs, list, sign, done, prune, BUCKET, MAX_BYTES, KEEP_BYTES, KEEP_MAX };
