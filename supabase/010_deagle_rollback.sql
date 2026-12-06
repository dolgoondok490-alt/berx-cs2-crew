-- 010 rollback: deagle-тэй тоглолт байвал constraint буцаахаас өмнө шалгана (байвал зогсоно).
begin;
do $$ begin
  if exists (select 1 from berx_matches where aim_weapon = 'deagle') then
    raise exception 'deagle-тэй тоглолт байна — rollback хийхгүй';
  end if;
end $$;
alter table berx_matches drop constraint if exists berx_matches_aim_weapon_check;
alter table berx_matches add constraint berx_matches_aim_weapon_check
  check (aim_weapon is null or aim_weapon in ('ak47', 'm4a4', 'm4a1s', 'awp'));
commit;
