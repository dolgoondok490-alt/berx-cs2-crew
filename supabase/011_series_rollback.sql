-- 011 ROLLBACK — berx_series хүснэгтийг устгана (цувралын түүх алга болно; map бүрийн тоглолт berx_matches-д хэвээр).
-- Эхлээд нөөцлөх:  create table berx_series_backup as table berx_series;
begin;
drop table if exists berx_series;
commit;
