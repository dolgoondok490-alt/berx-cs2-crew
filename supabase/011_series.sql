-- =========================================================
-- 011: BERX TOURNAMENT — дууссан цувралын (BO1/BO3/BO5) түүх
--   Map бүрийн тоглолт өмнөх шигээ berx_matches-д (MatchZy external_ref) бичигдэнэ;
--   энэ хүснэгт нь цувралыг (багийн нэр, бүрэлдэхүүн, map бүрийн дүн, ялагч) хадгална.
--   Зөвхөн ШИНЭ хүснэгт нэмнэ — одоо байгаа өгөгдөлд хүрэхгүй. Browser шууд хандахгүй (RLS + policy байхгүй).
-- =========================================================
begin;
create table if not exists berx_series (
  id           uuid primary key,
  format       text not null check (format in ('bo1', 'bo3', 'bo5')),
  team1_name   text not null,
  team2_name   text not null,
  team1        jsonb not null default '[]'::jsonb,   -- [{userId, nick, steamId}]
  team2        jsonb not null default '[]'::jsonb,
  maps         jsonb not null default '[]'::jsonb,   -- [{map, by, side, idx, winner, score1, score2, team1Start, ref}]
  winner       text check (winner in ('team1', 'team2')),
  score1       int not null default 0,
  score2       int not null default 0,
  created_at   bigint not null,
  finished_at  bigint,
  created_by   text
);
create index if not exists berx_series_finished_idx on berx_series (finished_at desc);
alter table berx_series enable row level security;
revoke all on berx_series from anon, authenticated;
grant select, insert, update, delete on berx_series to service_role;
commit;
