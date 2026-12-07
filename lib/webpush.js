/* =========================================================
 * Web Push (RFC 8030 + RFC 8291 aes128gcm + RFC 8292 VAPID) — гадны сангүй, зөвхөн Node crypto.
 *   • VAPID түлхүүр: env VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (base64url, `node scripts/gen-vapid.js`-ээр үүсгэнэ)
 *   • Хувийн түлхүүрийг код/лог/frontend-д хэзээ ч гаргахгүй. Frontend зөвхөн PUBLIC түлхүүр авна.
 * ========================================================= */
'use strict';
const crypto = require('crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s || ''), 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
// HKDF (RFC 5869): extract + expand (≤ 32 байт хангалттай)
const hkdf = (salt, ikm, info, len) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, len);

function generateVapidKeys() {
  const ec = crypto.createECDH('prime256v1'); ec.generateKeys();
  return { publicKey: b64u(ec.getPublicKey()), privateKey: b64u(ec.getPrivateKey()) };
}
function vapidFromEnv(env = process.env) {
  const pub = env.VAPID_PUBLIC_KEY, priv = env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return null;
  const P = unb64u(pub), D = unb64u(priv);
  if (P.length !== 65 || P[0] !== 4 || D.length !== 32) return null;
  return { publicKey: pub, P, D, subject: env.VAPID_SUBJECT || 'mailto:admin@berx.invalid' };
}
function privKeyObject(v) {
  return crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64u(v.D), x: b64u(v.P.subarray(1, 33)), y: b64u(v.P.subarray(33, 65)) }, format: 'jwk' });
}
// VAPID JWT (ES256, raw r||s гарын үсэг)
function vapidAuth(endpoint, v, ttlSec = 12 * 3600) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + ttlSec, sub: v.subject }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key: privKeyObject(v), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${v.publicKey}`;
}
// RFC 8291: payload-ыг хүлээн авагчийн (p256dh, auth) түлхүүрээр шифрлэнэ
function encrypt(payload, p256dh, auth, opts = {}) {
  const ua = unb64u(p256dh), secret = unb64u(auth);
  if (ua.length !== 65 || ua[0] !== 4) throw new Error('p256dh буруу');
  if (secret.length < 16) throw new Error('auth буруу');
  const ec = crypto.createECDH('prime256v1');
  if (opts.asPrivate) ec.setPrivateKey(opts.asPrivate); else ec.generateKeys();
  const as = ec.getPublicKey(), shared = ec.computeSecret(ua);
  const ikm = hkdf(secret, shared, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32);
  const salt = opts.salt || crypto.randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, ct]);
}
// Тестэд: хүлээн авагчийн талаас тайлах (RFC 8291-ийн урвуу)
function decrypt(body, uaPrivate, uaPublic, auth) {
  const salt = body.subarray(0, 16), idlen = body[20], as = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const ec = crypto.createECDH('prime256v1'); ec.setPrivateKey(uaPrivate);
  const shared = ec.computeSecret(as);
  const ikm = hkdf(auth, shared, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, as]), 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let i = pt.length - 1; while (i >= 0 && pt[i] === 0) i--;
  return pt.subarray(0, i).toString();     // сүүлийн 0x02 delimiter хасна
}
// Push service руу илгээх. Буцаах: { status } — 404/410 = захиалга хүчингүй (устгана)
async function send(sub, payload, v, { ttl = 3600, urgency = 'normal', topic = null, fetchImpl = fetch, timeoutMs = 6000 } = {}) {
  const endpoint = String(sub.endpoint || '');
  if (!/^https:\/\//.test(endpoint) && !(process.env.PUSH_ALLOW_HTTP === '1' && /^http:\/\/127\.0\.0\.1:/.test(endpoint))) throw new Error('endpoint буруу');
  const body = encrypt(typeof payload === 'string' ? payload : JSON.stringify(payload), sub.p256dh, sub.auth);
  const headers = { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgency, Authorization: vapidAuth(endpoint, v) };
  if (topic) headers.Topic = String(topic).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
  try { const r = await fetchImpl(endpoint, { method: 'POST', headers, body, signal: ac.signal }); return { status: r.status }; }
  finally { clearTimeout(t); }
}
module.exports = { generateVapidKeys, vapidFromEnv, vapidAuth, encrypt, decrypt, send, b64u, unb64u };
