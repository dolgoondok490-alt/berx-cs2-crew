#!/usr/bin/env node
// Утасны мэдэгдлийн (Web Push) VAPID түлхүүр үүсгэнэ. НЭГ удаа ажиллуулж, гарсан утгыг Vercel → Environment Variables-д хийнэ.
//   node scripts/gen-vapid.js
// VAPID_PRIVATE_KEY нууц: GitHub, чат, лог руу хэзээ ч хуулахгүй. Солих бол бүх гишүүн мэдэгдлээ дахин асаана.
const { generateVapidKeys } = require('../lib/webpush');
const k = generateVapidKeys();
console.log('VAPID_PUBLIC_KEY=' + k.publicKey);
console.log('VAPID_PRIVATE_KEY=' + k.privateKey);
console.log('VAPID_SUBJECT=mailto:<таны имэйл>');
