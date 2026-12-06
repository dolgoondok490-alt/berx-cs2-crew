// Тестийн хуурамч Supabase (PostgREST-ийн хэрэгтэй хэсэг). Production-д хэрэглэгдэхгүй.
const http = require('http'); const rows = {}; let rpcFail = 0; const files = {}; const buckets = { 'berx-demos': 52428800 };
let ingestLocal = null; try { ingestLocal = require('../../lib/matches.js').ingestLocal; } catch (e) { /* match history-гүй хувилбар */ } const port = +process.argv[2] || 3399; const KEY = 'sb_secret_TESTKEY123';
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c); const raw = Buffer.concat(chunks); const b = raw.toString();
  const u = new URL(req.url, 'http://x'); const t = u.pathname.split('/').pop();
  // ---- Storage (signed URL-ууд: token-оор, apikey-гүй) ----
  let sm;
  if ((sm = u.pathname.match(/^\/storage\/v1\/object\/upload\/sign\/([\w-]+)\/(.+)$/)) && req.method === 'PUT') {
    if (u.searchParams.get('token') !== 'up-' + sm[2]) { res.writeHead(403); return res.end('{"message":"bad token"}'); }
    if (raw.length > (buckets[sm[1]] || 52428800)) { res.writeHead(413); return res.end('{"message":"Payload too large"}'); }
    files[sm[1] + '/' + sm[2]] = raw; res.writeHead(200); return res.end(JSON.stringify({ Key: sm[1] + '/' + sm[2] }));
  }
  if ((sm = u.pathname.match(/^\/storage\/v1\/object\/sign\/([\w-]+)\/(.+)$/)) && req.method === 'GET') {
    const f = files[sm[1] + '/' + sm[2]]; if (!f || u.searchParams.get('token') !== 'dl-' + sm[2]) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/zip', 'content-length': f.length }); return res.end(f);
  }
  if (u.pathname === '/__files') { res.writeHead(200); return res.end(JSON.stringify(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.length])))); }
  if (u.pathname === '/__patch') { const P = JSON.parse(b); rows[u.searchParams.get('t')] = (rows[u.searchParams.get('t')] || []).map(x => String(x[u.searchParams.get('k')]) === u.searchParams.get('v') ? { ...x, ...P } : x); res.writeHead(200); return res.end('{}'); }
  if (u.pathname === '/__insert') { (rows[u.searchParams.get('t')] ||= []).push(JSON.parse(b)); res.writeHead(200); return res.end('{}'); }
  if (u.pathname === '/__rpcfail') { rpcFail = +u.searchParams.get('n') || 0; res.writeHead(200); return res.end('{}'); }   // дараагийн N rpc → 503 (сүлжээ/DB тасалдал)
  if (u.pathname === '/__dump') { res.writeHead(200); return res.end(JSON.stringify(rows)); }
  if (req.headers.apikey !== KEY || req.headers.authorization) { res.writeHead(401); return res.end('{"message":"Invalid API key"}'); }
  if (u.pathname.includes('/realtime/')) { res.writeHead(202); return res.end(); }
  if ((sm = u.pathname.match(/^\/storage\/v1\/object\/upload\/sign\/([\w-]+)\/(.+)$/)) && req.method === 'POST') { res.writeHead(200); return res.end(JSON.stringify({ url: `/object/upload/sign/${sm[1]}/${sm[2]}?token=up-${sm[2]}` })); }
  if ((sm = u.pathname.match(/^\/storage\/v1\/object\/authenticated\/([\w-]+)\/(.+)$/)) && req.method === 'HEAD') { const f = files[sm[1] + '/' + sm[2]]; res.writeHead(f ? 200 : 404, f ? { 'content-length': f.length } : {}); return res.end(); }
  if ((sm = u.pathname.match(/^\/storage\/v1\/object\/sign\/([\w-]+)\/(.+)$/)) && req.method === 'POST') { if (!files[sm[1] + '/' + sm[2]]) { res.writeHead(404); return res.end('{"message":"Object not found"}'); } res.writeHead(200); return res.end(JSON.stringify({ signedURL: `/object/sign/${sm[1]}/${sm[2]}?token=dl-${sm[2]}` })); }
  if ((sm = u.pathname.match(/^\/storage\/v1\/object\/([\w-]+)$/)) && req.method === 'DELETE') { const pre = JSON.parse(b || '{}').prefixes || []; for (const k of pre) delete files[sm[1] + '/' + k]; res.writeHead(200); return res.end(JSON.stringify(pre.map(n => ({ name: n })))); }
  if (u.pathname === '/rest/v1/rpc/berx_ingest_match' && req.method === 'POST') {
    if (rpcFail > 0) { rpcFail--; res.writeHead(503); return res.end('{"message":"Service Unavailable"}'); }
    try { const r = ingestLocal(rows, JSON.parse(b).p); res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(r)); }
    catch (e) { res.writeHead(e.status === 409 ? 409 : 400); return res.end(JSON.stringify({ code: e.status === 409 ? '23505' : '22023', message: e.message })); }
  }
  // BERX RANKED (006) функцуудын JS mirror — lib/ranking.js (SQL-тэй тэнцүү эсэхийг tests/ranking/sql.mjs шалгана)
  const RK = { berx_apply_rating: 'applyLocal', berx_adjust_rating: 'adjustLocal', berx_update_ranking_settings: 'settingsLocal', berx_ranking_summary: 'summaryLocal' };
  if (u.pathname.startsWith('/rest/v1/rpc/') && RK[t] && req.method === 'POST') {
    if (rpcFail > 0) { rpcFail--; res.writeHead(503); return res.end('{"message":"Service Unavailable"}'); }
    try { const fn = require('../../lib/ranking.js')[RK[t]]; const r = fn(rows, (JSON.parse(b || '{}') || {}).p || {}); res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(r)); }
    catch (e) { res.writeHead(/duplicate key/.test(e.message) ? 409 : 400); return res.end(JSON.stringify({ code: /duplicate key/.test(e.message) ? '23505' : '22023', message: e.message })); }
  }
  rows[t] ||= [];
  const match = (x) => { for (const [k, v] of u.searchParams) { const m = v.match(/^eq\.(.*)$/); if (m && String(x[k]) !== decodeURIComponent(m[1])) return false; const i = v.match(/^in\.\((.*)\)$/); if (i && !i[1].split(',').map(s => decodeURIComponent(s).replace(/^"|"$/g, '')).includes(String(x[k]))) return false;
    const lt = v.match(/^lt\.(.*)$/); if (lt && !(+x[k] < +decodeURIComponent(lt[1]))) return false; const gte = v.match(/^gte\.(.*)$/); if (gte && !(+x[k] >= +decodeURIComponent(gte[1]))) return false; } return true; };
  if (req.method === 'GET') { let r = rows[t].filter(match); const ord = u.searchParams.get('order'); if (ord) { const [col, dir] = ord.split('.'); r = r.slice().sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (dir === 'desc' ? -1 : 1)); } const lim = u.searchParams.get('limit'); if (lim) r = r.slice(0, +lim); res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(r)); }
  if (req.method === 'POST') { const row = JSON.parse(b); const oc = u.searchParams.get('on_conflict'); if (oc) { const ks = oc.split(','); const i = rows[t].findIndex(x => ks.every(k => String(x[k]) === String(row[k]))); if (i >= 0) rows[t][i] = { ...rows[t][i], ...row }; else rows[t].push(row); } else rows[t].push(row); res.writeHead(201); return res.end(); }
  if (req.method === 'PATCH') { const p = JSON.parse(b); rows[t] = rows[t].map(x => match(x) ? { ...x, ...p } : x); res.writeHead(204); return res.end(); }
  if (req.method === 'DELETE') { rows[t] = rows[t].filter(x => !match(x)); res.writeHead(204); return res.end(); }
}).listen(port, '127.0.0.1');
