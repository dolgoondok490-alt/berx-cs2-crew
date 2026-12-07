-- =========================================================
-- 013: BERX PUSH — утасны мэдэгдэл (PWA Web Push)
--   • berx_push_subs: төхөөрөмж бүрийн push захиалга (endpoint + нийтийн түлхүүр) + ангиллын тохиргоо
--   • Нууц түлхүүр (VAPID_PRIVATE_KEY) DB-д БИШ — зөвхөн Vercel env-д.
--   Зөвхөн ШИНЭ хүснэгт нэмнэ — одоо байгаа өгөгдөлд хүрэхгүй.
-- =========================================================
begin;
create table if not exists berx_push_subs (
  id          text primary key,                                  -- sha256(endpoint)
  user_id     text not null references users(id) on delete cascade,
  endpoint    text not null check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh      text not null check (length(p256dh) between 80 and 100),
  auth        text not null check (length(auth) between 16 and 32),
  prefs       jsonb not null default '{"server":true,"tournament":true,"rank":true}'::jsonb,
  ua          text,
  created_at  bigint not null,
  last_ok_at  bigint,
  fails       int not null default 0
);
create index if not exists berx_push_subs_user_idx on berx_push_subs (user_id);
alter table berx_push_subs enable row level security;
revoke all on berx_push_subs from anon, authenticated;
grant select, insert, update, delete on berx_push_subs to service_role;
commit;
