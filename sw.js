/* BERX service worker — утасны мэдэгдэл (Web Push). Кэш хийхгүй (сайт үргэлж шинэ хувилбараа ачаална). */
'use strict';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  const url = /^#[\w-]{1,40}$/.test(d.url || '') ? d.url : '#dashboard';
  e.waitUntil(self.registration.showNotification(String(d.title || 'BERX').slice(0, 80), {
    body: String(d.body || '').slice(0, 240),
    icon: 'assets/brand/berx-logo-192.png',
    badge: 'assets/brand/berx-logo-192.png',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    timestamp: d.at || Date.now(),
    data: { url }
  }));
});

// Мэдэгдэл дээр дарвал: нээлттэй BERX цонх руу шилжинэ, байхгүй бол шинээр нээнэ
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const hash = (e.notification.data && e.notification.data.url) || '#dashboard';
  const target = new URL('./' + hash, self.registration.scope).href;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope)) { await c.focus(); try { await c.navigate(target); } catch (_) { c.postMessage({ berxNav: hash }); } return; }
    }
    await self.clients.openWindow(target);
  })());
});

// Браузер захиалгыг шинэчилбэл (түлхүүр хуучирсан г.м.) сайтад дахин бүртгэнэ
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil((async () => {
    const k = await fetch('api/push/key', { credentials: 'same-origin' }).then(r => r.json()).catch(() => ({}));
    if (!k.publicKey) return;
    const raw = atob(k.publicKey.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((k.publicKey.length + 3) % 4));
    const key = Uint8Array.from(raw, c => c.charCodeAt(0));
    const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await fetch('api/action', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'push.subscribe', payload: { sub: sub.toJSON() } }) });
  })().catch(() => {}));
});
