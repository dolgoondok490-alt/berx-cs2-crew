-- =========================================================
-- 012: BERX DEMO — тоглолтын GOTV demo (MatchZy → agent → Supabase Storage)
--   • berx_demos: demo бүрийн мэдээлэл (тоглолттой MatchZy ref-ээр холбогдоно)
--   • Storage bucket berx-demos: PRIVATE (гишүүд зөвхөн сайтаас 10 минутын signed URL-аар татна), нэг файл ≤ 50MB
--   Зөвхөн ШИНЭ хүснэгт/bucket нэмнэ — одоо байгаа өгөгдөлд хүрэхгүй.
-- =========================================================
begin;
create table if not exists berx_demos (
  id          uuid primary key,
  ref         text not null check (ref ~ '^matchzy:[0-9]{1,12}:[0-9]$'),   -- berx_matches.external_ref
  match_id    text,
  path        text not null unique,
  file_name   text,
  size        bigint not null check (size > 0),
  created_at  bigint not null
);
create index if not exists berx_demos_ref_idx on berx_demos (ref);
create index if not exists berx_demos_created_idx on berx_demos (created_at desc);
alter table berx_demos enable row level security;
revoke all on berx_demos from anon, authenticated;
grant select, insert, update, delete on berx_demos to service_role;

insert into storage.buckets (id, name, public, file_size_limit)
values ('berx-demos', 'berx-demos', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;
commit;
