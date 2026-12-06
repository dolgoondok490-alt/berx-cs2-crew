-- 012 ROLLBACK — berx_demos хүснэгт устна. Storage-ийн файлуудыг эхлээд Supabase → Storage → berx-demos дээрээс устгана
-- (bucket хоосон биш бол устгагдахгүй). Дараа нь:
begin;
drop table if exists berx_demos;
delete from storage.buckets where id = 'berx-demos' and not exists (select 1 from storage.objects where bucket_id = 'berx-demos');
commit;
