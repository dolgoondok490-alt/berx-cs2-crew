-- 009 буцаалт — ЗӨВХӨН import хийгээгүй үед (BRP олгосон бол энэ файлыг БҮҮ ажиллуул; ledger-ийг нөхөх засвараар залруулна).
do $$ begin
  if exists (select 1 from berx_roster_backfill_manifest where status = 'imported') then
    raise exception 'roster backfill already imported — rollback refused';
  end if;
end $$;
drop function if exists berx_roster_backfill_cancel(jsonb);
drop function if exists berx_roster_backfill_import(jsonb);
drop function if exists berx_roster_backfill_approve(jsonb);
drop function if exists berx_roster_backfill_validate(text, jsonb);
drop table if exists berx_roster_backfill_manifest;
do $$ begin
  if not exists (select 1 from berx_ranked_matches where origin = 'roster_backfill') then
    alter table berx_ranked_matches drop constraint if exists berx_ranked_matches_origin_chk;
    alter table berx_ranked_matches add constraint berx_ranked_matches_origin_chk check (origin in ('live', 'historical_import'));
  end if;
end $$;
