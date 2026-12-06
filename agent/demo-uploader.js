/* =========================================================
 * BERX Agent — GOTV demo хуулагч
 *  MatchZy map дуусахад demo-г (zip) matchzy_demo_upload_url руу POST хийнэ → энэ agent (зөвхөн 127.0.0.1, token-той).
 *  Agent сайтаас нэг удаагийн signed upload URL авч файлыг Supabase Storage руу ШУУД хуулаад сайтад бүртгүүлнэ.
 *  • Supabase түлхүүр agent-д байхгүй (зөвхөн тухайн нэг файлд хүчинтэй URL).
 *  • Амжилтгүй бол дараалал (agent/demos-queue) — 3 удаа дахин оролдоно; agent restart-ийн дараа ч үргэлжилнэ.
 *  • > 50MB demo-г хуулахгүй (MatchZy серверийн MatchZy/ хавтсанд хадгалсан хэвээр).
 * ========================================================= */
'use strict';
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 50 * 1024 * 1024;
const RETRY_MS = [30e3, 120e3, 600e3];

function createDemoUploader({ dir, api, log = () => {}, fetchImpl = (...a) => fetch(...a), retryMs = RETRY_MS, maxBytes = MAX_BYTES }) {
  fs.mkdirSync(dir, { recursive: true });
  const busy = new Set();
  const metaFile = (f) => f + '.json';

  // MatchZy-ийн POST (body = zip). Толгой: MatchZy-FileName, MatchZy-MapNumber, MatchZy-MatchId
  function receive(req) {
    return new Promise((resolve, reject) => {
      const h = (k) => String(req.headers[k.toLowerCase()] || '');
      const meta = { matchId: h('MatchZy-MatchId').replace(/\D/g, '').slice(0, 12), mapNumber: Number(h('MatchZy-MapNumber')) || 0,
        fileName: h('MatchZy-FileName').replace(/[^\w.\-]/g, '_').slice(0, 120) || 'demo.zip' };
      if (!meta.matchId) { req.resume(); return reject(new Error('MatchZy-MatchId толгой алга')); }
      if (!/\.(zip|dem)$/i.test(meta.fileName)) meta.fileName += '.zip';
      const file = path.join(dir, `${meta.matchId}_${meta.mapNumber}_${Date.now()}.zip`);
      const out = fs.createWriteStream(file); let size = 0, tooBig = false;
      req.on('data', (c) => { size += c.length; if (size > maxBytes + 1) { tooBig = true; req.destroy(); } });
      req.pipe(out);
      const fail = (e) => { out.destroy(); fs.rm(file, { force: true }, () => {}); reject(e); };
      req.on('error', () => fail(new Error(tooBig ? `Demo хэт том (> ${Math.round(maxBytes / 1048576)}MB) — серверийн MatchZy хавтсанд хадгалагдсан` : 'Demo дутуу ирлээ')));
      req.on('aborted', () => fail(new Error(tooBig ? `Demo хэт том (> ${Math.round(maxBytes / 1048576)}MB) — серверийн MatchZy хавтсанд хадгалагдсан` : 'Demo дутуу ирлээ')));
      out.on('finish', () => {
        if (tooBig) return fail(new Error(`Demo хэт том (> ${Math.round(maxBytes / 1048576)}MB)`));
        meta.size = size; meta.tries = 0;
        fs.writeFileSync(metaFile(file), JSON.stringify(meta));
        resolve({ file, meta });
      });
    });
  }
  async function upload(file) {
    if (busy.has(file) || !fs.existsSync(file)) return;
    busy.add(file);
    let meta; try { meta = JSON.parse(fs.readFileSync(metaFile(file), 'utf8')); } catch (e) { meta = null; }
    try {
      if (!meta) throw Object.assign(new Error('meta алга'), { fatal: true });
      const s = await api('demo/sign', { matchId: meta.matchId, mapNumber: meta.mapNumber, fileName: meta.fileName, size: meta.size });
      const body = fs.readFileSync(file);
      const r = await fetchImpl(s.uploadUrl, { method: 'PUT', body, headers: { 'content-type': 'application/zip', 'x-upsert': 'false', 'cache-control': 'max-age=3600' }, signal: AbortSignal.timeout(10 * 60e3) });
      if (!r.ok) throw new Error('Storage ' + r.status + ' ' + (await r.text().catch(() => '')).slice(0, 120));
      await api('demo/done', { matchId: meta.matchId, mapNumber: meta.mapNumber, fileName: meta.fileName, size: meta.size, path: s.path });
      log(`🎬 Demo хуулагдлаа: ${meta.fileName} (${(meta.size / 1048576).toFixed(1)}MB) — сайтаас татаж болно`);
      fs.rmSync(file, { force: true }); fs.rmSync(metaFile(file), { force: true });
    } catch (e) {
      const fatal = e.fatal || /\b(413|400)\b/.test(e.message);
      meta = meta || {}; meta.tries = (meta.tries || 0) + 1;
      if (fatal || meta.tries > retryMs.length) {
        log(`⚠ Demo хуулагдсангүй (${meta.fileName || path.basename(file)}): ${e.message}${fatal ? '' : ' — дахин оролдохгүй'}. Серверийн MatchZy хавтсанд хадгалагдсан.`);
        fs.rmSync(file, { force: true }); fs.rmSync(metaFile(file), { force: true });
      } else {
        try { fs.writeFileSync(metaFile(file), JSON.stringify(meta)); } catch (err) { /* ignore */ }
        log(`⚠ Demo хуулахад алдаа (${e.message}) — ${Math.round(retryMs[meta.tries - 1] / 1000)}с-ийн дараа дахин оролдоно`);
        setTimeout(() => upload(file), retryMs[meta.tries - 1]).unref();
      }
    } finally { busy.delete(file); }
  }
  // agent restart: дараалалд үлдсэнийг үргэлжлүүлнэ
  function resume() { for (const f of fs.readdirSync(dir)) if (/\.zip$/.test(f) && fs.existsSync(metaFile(path.join(dir, f)))) upload(path.join(dir, f)); }
  return { receive, upload, resume, dir };
}
module.exports = { createDemoUploader, MAX_BYTES };
