-- =========================================================
-- 009 — BERX RANKING: agent 1.5.1-ийн "roster 0v0" алдаанд өртсөн Ranked тоглолтуудын нэг удаагийн BRP нөхөлт
-- Supabase → SQL Editor → Run. Дахин ажиллуулахад аюулгүй. Шаардлага: 005, 006, 007, 008.
--
-- Яагаад: 2026-12-05-нд agent 1.5.1 Ranked тоглолтын roster-ийг 0v0 түгжсэн тул сайт бүх тоглолтыг
--   not_eligible · roster_size гэж BRP олгоогүй (agent 1.5.2-оор засагдсан). Admin-ий шийдвэр (2026-12-06):
--   зөвхөн BERX-д бүртгэлтэй (Steam холбосон) тоглогчид BRP авна; бүртгэлгүй тоглогч BRP авахгүй.
--
-- ⚠ Энэ migration ӨӨРӨӨ BRP ӨӨРЧЛӨХГҮЙ. Зөвхөн механизм нэмнэ (008-тай ижил загвар):
--   1. berx_roster_backfill_approve  — admin баталсан яг жагсаалт (match ID + revision + fingerprint)
--   2. berx_roster_backfill_import   — dry_run=true (анхдагч): бүх шалгалт + яг ижил тооцоо, ЮУ Ч БИЧИХГҮЙ
--                                      dry_run=false: нэг transaction-д цагийн дарааллаар
-- Хатуу хүрээ:
--   • Зөвхөн match_type='ranked', completed, CT/T ялагчтай, одоогийн шийдвэр нь яг not_eligible · roster_size,
--     2026-12-05 00:00 – 2026-12-06 12:00 (UB) хооронд эхэлсэн тоглолт. Нийт 5-аас илүүгүй.
--   • Competitive: MatchZy, 10 тоглогч 5v5 · AIM 1v1: 2 тоглогч 1v1.
--   • Өөрчлөлт нь тухайн тоглолтын БҮРТГЭЛТЭЙ БҮХ тоглогчийг яг нэг удаа агуулна (сонгож хасах боломжгүй);
--     бүртгэлгүй тоглогчид өөрчлөлт байхгүй. Үр дүн = багийн ялалт, delta = томъёо (competitive-v1 / aim ±30).
--   • Тоглолтын төрөл, оноо, статистик, lock өөрчлөгдөхгүй. Ердийн Ranked шалгалт (007) өөрчлөгдөхгүй.
-- Эрх: зөвхөн service_role / SQL Editor. Буцаах: 009_roster_backfill_rollback.sql (import хийгээгүй үед).
-- =========================================================

-- ---------- Шийдвэрийн гарал үүсэл: roster_backfill нэмнэ ----------
do $$ begin
  if exists (select 1 from pg_constraint where conname = 'berx_ranked_matches_origin_chk') then
    alter table berx_ranked_matches drop constraint berx_ranked_matches_origin_chk;
  end if;
  alter table berx_ranked_matches add constraint berx_ranked_matches_origin_chk check (origin in ('live', 'historical_import', 'roster_backfill'));
end $$;

create table if not exists berx_roster_backfill_manifest (
  batch_id          text not null check (batch_id ~ '^[a-z0-9-]{3,40}$'),
  seq               int  not null check (seq between 1 and 5),
  match_id          text not null references berx_matches(id) on delete restrict,
  mode              text not null check (mode in ('competitive', 'aim1v1')),
  approved_revision int  not null check (approved_revision >= 1),
  fingerprint       text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  started_at        bigint not null,
  approved_by       text not null,
  approval_reason   text not null check (length(approval_reason) between 10 and 300),
  status            text not null default 'approved' check (status in ('approved', 'imported', 'cancelled')),
  approved_at       bigint not null,
  imported_at       bigint,
  primary key (batch_id, seq)
);
create unique index if not exists berx_roster_backfill_match_uq on berx_roster_backfill_manifest (match_id) where status <> 'cancelled';
alter table berx_roster_backfill_manifest enable row level security;
revoke all on berx_roster_backfill_manifest from anon, authenticated;
grant select, insert, update on berx_roster_backfill_manifest to service_role;
revoke delete, truncate on berx_roster_backfill_manifest from service_role;

-- ---------- Шалгалт ----------
create or replace function berx_roster_backfill_validate(p_match_id text, p_changes jsonb) returns text
language plpgsql stable security invoker set search_path = public as $$
declare
  m record; r record; c jsonb; v_uid text; v_dc numeric; v_sc numeric; v_n int; v_linked int; v_size int; v_players int;
begin
  select * into m from berx_matches where id = p_match_id;
  if not found then return 'match_not_found'; end if;
  if m.match_type is distinct from 'ranked' then return 'not_ranked'; end if;
  if m.mode not in ('competitive', 'aim1v1') then return 'bad_mode'; end if;
  if m.mode = 'competitive' and m.source is distinct from 'matchzy' then return 'not_matchzy'; end if;
  if m.status is distinct from 'completed' then return 'not_completed'; end if;
  if m.winner is null or m.winner not in ('CT', 'T') then return 'draw_or_no_winner'; end if;
  if m.started_at < 1796400000000 or m.started_at >= 1796529600000 then return 'outside_window'; end if;
  if m.score_ct is null or m.score_t is null or (m.winner = 'CT' and m.score_ct <= m.score_t) or (m.winner = 'T' and m.score_t <= m.score_ct) then return 'score_winner_mismatch'; end if;
  if coalesce(m.rounds_played, 0) < 1 then return 'rounds_mismatch'; end if;
  select * into r from berx_ranked_matches where match_id = m.id;
  if not found or r.status is distinct from 'not_eligible' or r.reason is distinct from 'roster_size' then return 'not_roster_size_decision'; end if;
  if exists (select 1 from berx_rating_changes where match_id = m.id) then return 'already_rated'; end if;

  v_size := case when m.mode = 'competitive' then 5 else 1 end;
  select count(*) into v_players from berx_match_players where match_id = m.id;
  if v_players <> 2 * v_size then return 'player_count'; end if;
  if (select count(*) from berx_match_players where match_id = m.id and team = 'CT') <> v_size or (select count(*) from berx_match_players where match_id = m.id and team = 'T') <> v_size then return 'team_size'; end if;
  if exists (select 1 from berx_match_players where match_id = m.id and steam_id !~ '^7656119[0-9]{10}$') then return 'bad_steam_id'; end if;
  if exists (select 1 from berx_match_players where match_id = m.id and (kills < 0 or deaths < 0 or assists < 0 or headshot_kills < 0 or headshot_kills > kills
             or coalesce(damage, 0) < 0 or rounds_played is null or rounds_played < ceil(m.rounds_played * 0.5) or rounds_played > m.rounds_played)) then return 'bad_statistics'; end if;

  -- Өөрчлөлт: бүртгэлтэй БҮХ тоглогч яг нэг удаа, бүртгэлгүй хүн байхгүй
  select count(*) into v_linked from berx_match_players mp where mp.match_id = m.id and exists (select 1 from users u where u.steam_id = mp.steam_id);
  if v_linked = 0 then return 'no_linked_players'; end if;
  if jsonb_typeof(p_changes) is distinct from 'array' then return 'no_changes'; end if;
  v_n := jsonb_array_length(p_changes);
  if v_n <> v_linked then return 'changes_must_cover_all_linked'; end if;
  if (select count(distinct x->>'steam_id') from jsonb_array_elements(p_changes) x
       where exists (select 1 from berx_match_players mp where mp.match_id = m.id and mp.steam_id = x->>'steam_id')) <> v_n then return 'changes_not_roster'; end if;
  if (select count(distinct x->>'user_id') from jsonb_array_elements(p_changes) x) <> v_n then return 'duplicate_user'; end if;
  for c in select x from jsonb_array_elements(p_changes) x loop
    select id into v_uid from users where steam_id = c->>'steam_id';
    if v_uid is null or v_uid is distinct from c->>'user_id' then return 'user_steam_mismatch'; end if;
    if c->>'result' is distinct from (select case when mp.team = m.winner then 'win' else 'loss' end from berx_match_players mp where mp.match_id = m.id and mp.steam_id = c->>'steam_id') then return 'wrong_result'; end if;
    if coalesce(c->>'delta_calc', '') !~ '^-?[0-9]{1,4}$' then return 'bad_delta'; end if;
    v_dc := (c->>'delta_calc')::numeric;
    if m.mode = 'aim1v1' then
      if v_dc <> (case when c->>'result' = 'win' then 30 else -30 end) then return 'aim_delta'; end if;
      if c ? 'score' and c->>'score' is not null then return 'aim_score'; end if;
    else
      if (c->>'result' = 'win' and v_dc not between 150 and 230) or (c->>'result' = 'loss' and v_dc not between -200 and -130) then return 'delta_out_of_range'; end if;
      if coalesce(c->>'score', '') !~ '^[0-9]+(\.[0-9]+)?$' then return 'bad_score'; end if;
      v_sc := (c->>'score')::numeric;
      if v_sc < 0 or v_sc > 100 then return 'bad_score'; end if;
      if abs(v_dc - (case when c->>'result' = 'win' then round(150 + 0.8 * v_sc) else -round(200 - 0.7 * v_sc) end)) > 1 then return 'delta_score_mismatch'; end if;
    end if;
  end loop;
  return null;
end $$;

-- ---------- 1. Батлах (BRP өөрчлөхгүй). revision null бол одоогийнхыг бүртгэнэ ----------
-- p: { batch_id, admin_id, reason, matches: [{ match_id, revision?, fingerprint?, expect: { mode, score_ct, score_t, winner } }] (цагийн дарааллаар) }
create or replace function berx_roster_backfill_approve(p jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_batch text := p->>'batch_id'; v_admin text := coalesce(p->>'admin_id', ''); v_reason text := btrim(coalesce(p->>'reason', ''));
  x jsonb; m record; v_seq int := 0; v_prev bigint := 0; v_fp text; v_err text; v_out jsonb := '[]'::jsonb;
begin
  if v_batch is null or v_batch !~ '^[a-z0-9-]{3,40}$' then raise exception 'backfill: invalid batch_id' using errcode = '22023'; end if;
  if not exists (select 1 from users where id = v_admin) then raise exception 'backfill: admin_id must be an existing user' using errcode = '22023'; end if;
  if length(v_reason) < 10 then raise exception 'backfill: approval reason required (10+)' using errcode = '22023'; end if;
  if jsonb_typeof(p->'matches') is distinct from 'array' or jsonb_array_length(p->'matches') not between 1 and 5 then raise exception 'backfill: 1..5 matches' using errcode = '22023'; end if;
  lock table berx_roster_backfill_manifest in share row exclusive mode;
  if exists (select 1 from berx_roster_backfill_manifest where batch_id = v_batch) then raise exception 'backfill: batch already exists' using errcode = '22023'; end if;
  if (select count(*) from berx_roster_backfill_manifest where status <> 'cancelled') + jsonb_array_length(p->'matches') > 5 then raise exception 'backfill: one-time backfill is limited to 5 matches in total' using errcode = '22023'; end if;
  for x in select e from jsonb_array_elements(p->'matches') e loop
    v_seq := v_seq + 1;
    select * into m from berx_matches where id = x->>'match_id' for share;
    if not found then raise exception 'backfill: match % not found', x->>'match_id' using errcode = '22023'; end if;
    if x ? 'revision' and x->>'revision' is not null and m.revision <> (x->>'revision')::int then raise exception 'backfill: match % revision is %, not %', m.id, m.revision, x->>'revision' using errcode = '22023'; end if;
    v_fp := berx_match_fingerprint(m.id);
    if x ? 'fingerprint' and x->>'fingerprint' is not null and v_fp <> x->>'fingerprint' then raise exception 'backfill: match % data changed (fingerprint)', m.id using errcode = '22023'; end if;
    if x->'expect' is not null and (m.mode is distinct from x->'expect'->>'mode' or m.score_ct is distinct from (x->'expect'->>'score_ct')::int
       or m.score_t is distinct from (x->'expect'->>'score_t')::int or m.winner is distinct from x->'expect'->>'winner') then
      raise exception 'backfill: match % differs from the reviewed dry run (mode/score/winner)', m.id using errcode = '22023'; end if;
    v_err := berx_roster_backfill_validate(m.id, '[]'::jsonb);
    if v_err is not null and v_err not in ('changes_must_cover_all_linked') then raise exception 'backfill: match % not eligible: %', m.id, v_err using errcode = '22023'; end if;
    if m.started_at <= v_prev then raise exception 'backfill: matches must be in chronological order' using errcode = '22023'; end if;
    v_prev := m.started_at;
    insert into berx_roster_backfill_manifest (batch_id, seq, match_id, mode, approved_revision, fingerprint, started_at, approved_by, approval_reason, approved_at)
      values (v_batch, v_seq, m.id, m.mode, m.revision, v_fp, m.started_at, v_admin, left(v_reason, 300), v_now);
    v_out := v_out || jsonb_build_object('match_id', m.id, 'revision', m.revision, 'fingerprint', v_fp);
  end loop;
  insert into berx_ranking_audit (action, target, detail, reason, admin_id, created_at)
    values ('roster_backfill_approve', v_batch, jsonb_build_object('batch_id', v_batch, 'matches', v_out, 'status', 'approved'), left(v_reason, 300), v_admin, v_now);
  return jsonb_build_object('ok', true, 'batch_id', v_batch, 'matches', v_out, 'status', 'approved');
end $$;

-- ---------- 2. Хэрэгжүүлэх (dry_run = true → юу ч бичихгүй) ----------
-- p: { batch_id, admin_id, reason, dry_run, matches: [{ match_id, changes: [{ user_id, steam_id, result, score, delta_calc, detail, reason }] }] (manifest-ийн дарааллаар) }
create or replace function berx_roster_backfill_import(p jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_batch text := p->>'batch_id'; v_admin text := coalesce(p->>'admin_id', ''); v_reason text := btrim(coalesce(p->>'reason', ''));
  v_dry boolean := coalesce((p->>'dry_run')::boolean, true);
  mf record; x jsonb; c jsonb; m record; v_i int := 0; v_err text; v_ids text[]; v_prev int; v_delta int; v_new int; v_cid bigint;
  v_formula text; v_out jsonb := '[]'::jsonb; v_mo jsonb; v_total int; v_imported int; v_approved int;
begin
  if v_batch is null then raise exception 'backfill: batch_id required' using errcode = '22023'; end if;
  if not exists (select 1 from users where id = v_admin) then raise exception 'backfill: admin_id must be an existing user' using errcode = '22023'; end if;
  if length(v_reason) < 10 then raise exception 'backfill: reason required (10+)' using errcode = '22023'; end if;
  perform 1 from berx_roster_backfill_manifest where batch_id = v_batch order by seq for update;
  select count(*), count(*) filter (where status = 'imported'), count(*) filter (where status = 'approved') into v_total, v_imported, v_approved
    from berx_roster_backfill_manifest where batch_id = v_batch;
  if v_total = 0 then raise exception 'backfill: unknown batch' using errcode = '22023'; end if;
  if v_imported = v_total then return jsonb_build_object('ok', true, 'batch_id', v_batch, 'already_imported', true, 'awarded', false); end if;
  if v_approved <> v_total then raise exception 'backfill: batch is not in approved state' using errcode = '22023'; end if;
  if jsonb_typeof(p->'matches') is distinct from 'array' or jsonb_array_length(p->'matches') <> v_total then raise exception 'backfill: matches must equal the approved manifest' using errcode = '22023'; end if;

  begin
    select array_agg(distinct c2->>'user_id' order by c2->>'user_id') into v_ids from jsonb_array_elements(p->'matches') x2, jsonb_array_elements(x2->'changes') c2;
    insert into berx_ratings (user_id, steam_id, created_at, updated_at)
      select distinct on (c2->>'user_id') c2->>'user_id', c2->>'steam_id', v_now, v_now
        from jsonb_array_elements(p->'matches') x2, jsonb_array_elements(x2->'changes') c2
       where c2->>'steam_id' ~ '^7656119[0-9]{10}$' order by c2->>'user_id'
      on conflict (user_id) do nothing;
    perform 1 from berx_ratings where user_id = any(v_ids) order by user_id for update;

    for mf in select * from berx_roster_backfill_manifest where batch_id = v_batch order by seq loop
      v_i := v_i + 1;
      x := p->'matches'->(v_i - 1);
      if x->>'match_id' is distinct from mf.match_id then raise exception 'backfill: match order/ID differs from manifest at %', v_i using errcode = '22023'; end if;
      select * into m from berx_matches where id = mf.match_id for update;
      if m.revision <> mf.approved_revision then raise exception 'backfill: match % changed (revision % ≠ approved %)', m.id, m.revision, mf.approved_revision using errcode = '22023'; end if;
      if berx_match_fingerprint(m.id) <> mf.fingerprint then raise exception 'backfill: match % data changed after approval', m.id using errcode = '22023'; end if;
      perform 1 from berx_ranked_matches where match_id = m.id for update;
      v_err := berx_roster_backfill_validate(m.id, x->'changes');
      if v_err is not null then raise exception 'backfill: match % failed validation: %', m.id, v_err using errcode = '22023'; end if;
      v_formula := case when m.mode = 'competitive' then 'competitive-v1' else 'aim-fixed-v1' end;

      update berx_ranked_matches set status = 'rated', reason = 'roster_backfill', formula = v_formula, revision = m.revision, proposal = null,
             note = left('batch ' || v_batch || ': ' || v_reason, 300), decided_by = v_admin, decided_at = v_now, updated_at = v_now, origin = 'roster_backfill'
       where match_id = m.id and status = 'not_eligible' and reason = 'roster_size';
      if not found then raise exception 'backfill: match % decision changed concurrently', m.id using errcode = '22023'; end if;
      v_mo := jsonb_build_object('match_id', m.id, 'mode', m.mode, 'map', m.map, 'started_at', m.started_at, 'score_ct', m.score_ct, 'score_t', m.score_t, 'winner', m.winner, 'changes', '[]'::jsonb);
      for c in select e from jsonb_array_elements(x->'changes') e order by e->>'user_id' loop
        select brp into v_prev from berx_ratings where user_id = c->>'user_id';
        v_delta := greatest((c->>'delta_calc')::int, -v_prev);
        v_new := v_prev + v_delta;
        insert into berx_rating_changes (kind, match_id, user_id, steam_id, mode, result, score, delta_calc, delta, prev_brp, new_brp, formula, detail, reason, created_at)
          values ('match', m.id, c->>'user_id', c->>'steam_id', m.mode, c->>'result', case when m.mode = 'competitive' then (c->>'score')::numeric end, (c->>'delta_calc')::int, v_delta, v_prev, v_new, v_formula,
                  coalesce(c->'detail', '{}'::jsonb) || jsonb_build_object('roster_backfill', true, 'batch_id', v_batch, 'rank_before', berx_rank_name(v_prev), 'rank_after', berx_rank_name(v_new)),
                  left('Roster засварын нөхөлт · ' || coalesce(c->>'reason', c->>'result'), 300), v_now)
          returning id into v_cid;
        update berx_ratings set brp = v_new, peak = greatest(peak, v_new), steam_id = c->>'steam_id', ranked_matches = ranked_matches + 1,
          wins = wins + (c->>'result' = 'win')::int, losses = losses + (c->>'result' = 'loss')::int, last_change_id = v_cid, last_match_at = v_now, updated_at = v_now
          where user_id = c->>'user_id';
        v_mo := jsonb_set(v_mo, '{changes}', (v_mo->'changes') || jsonb_build_object('user_id', c->>'user_id', 'steam_id', c->>'steam_id', 'result', c->>'result',
                  'prev_brp', v_prev, 'delta_calc', (c->>'delta_calc')::int, 'delta', v_delta, 'new_brp', v_new));
      end loop;
      insert into berx_ranking_audit (action, target, detail, reason, admin_id, created_at)
        values ('roster_backfill', m.id, jsonb_build_object('batch_id', v_batch, 'match_id', m.id, 'revision', m.revision, 'formula', v_formula, 'fingerprint', mf.fingerprint,
                'approved_by', mf.approved_by, 'changes', jsonb_array_length(x->'changes')), left(v_reason, 300), v_admin, v_now);
      update berx_roster_backfill_manifest set status = 'imported', imported_at = v_now where batch_id = v_batch and seq = mf.seq;
      v_out := v_out || v_mo;
    end loop;
    if v_dry then raise exception using errcode = 'BXDRY', message = 'roster backfill dry run'; end if;
  exception when sqlstate 'BXDRY' then
    return jsonb_build_object('ok', true, 'batch_id', v_batch, 'dry_run', true, 'awarded', false, 'matches', v_out);
  end;
  return jsonb_build_object('ok', true, 'batch_id', v_batch, 'dry_run', false, 'awarded', true, 'matches', v_out);
end $$;

-- Батласан боловч хэрэгжүүлээгүй batch-ийг цуцлах (BRP өөрчлөхгүй)
create or replace function berx_roster_backfill_cancel(p jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint; v_n int;
begin
  if not exists (select 1 from users where id = coalesce(p->>'admin_id', '')) then raise exception 'backfill: admin_id must be an existing user' using errcode = '22023'; end if;
  update berx_roster_backfill_manifest set status = 'cancelled' where batch_id = p->>'batch_id' and status = 'approved';
  get diagnostics v_n = row_count;
  insert into berx_ranking_audit (action, target, detail, reason, admin_id, created_at)
    values ('roster_backfill_cancel', p->>'batch_id', jsonb_build_object('cancelled', v_n), left(coalesce(p->>'reason', 'cancel'), 300), p->>'admin_id', v_now);
  return jsonb_build_object('ok', true, 'cancelled', v_n);
end $$;

revoke all on function berx_roster_backfill_validate(text, jsonb), berx_roster_backfill_approve(jsonb), berx_roster_backfill_import(jsonb), berx_roster_backfill_cancel(jsonb) from public, anon, authenticated;
grant execute on function berx_roster_backfill_validate(text, jsonb), berx_roster_backfill_approve(jsonb), berx_roster_backfill_import(jsonb), berx_roster_backfill_cancel(jsonb) to service_role;
