-- 010: AIM "Deagle only" зэвсэг (aim_weapon = 'deagle'). Зөвхөн CHECK constraint-ийг өргөтгөнө; өгөгдөл өөрчлөхгүй.
begin;
alter table berx_matches drop constraint if exists berx_matches_aim_weapon_check;
alter table berx_matches add constraint berx_matches_aim_weapon_check
  check (aim_weapon is null or aim_weapon in ('ak47', 'm4a4', 'm4a1s', 'awp', 'deagle'));
commit;
