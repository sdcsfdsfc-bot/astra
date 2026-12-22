-- Run after verify-supabase.sql with migration 0002 mounted at this path.
\i /tmp/astra-publications.sql
\i /tmp/astra-publications.sql

begin;
insert into auth.users values ('51a00000-0000-4000-8000-000000000001'), ('51a00000-0000-4000-8000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub', '51a00000-0000-4000-8000-000000000001', true);
insert into astra_notes (id, title, subject, body, board) values (
  'lecture-note', '함수열', '해석학', '공개한 풀이',
  '{"cards":[{"id":"one","anchor":{"x":0.2,"y":0.5}}],"edges":[],"strokes":[]}'
);

do $$
begin
  if (select count(*) from astra_publication_status('lecture-note')) <> 1
      or exists (select 1 from astra_publication_status('lecture-note') where share_id is not null) then
    raise exception 'A new note unexpectedly has a publication';
  end if;
  if exists(select 1 from astra_publish_note('lecture-note', 1)) then
    raise exception 'A missing revision was published';
  end if;
end;
$$;

select set_config('astra_test.share_id', (select share_id::text from astra_publish_note('lecture-note', 0)), true);
update astra_notes set body = '아직 비공개인 풀이', revision = 1 where id = 'lecture-note';

select set_config('request.jwt.claim.sub', '51a00000-0000-4000-8000-000000000002', true);
do $$
begin
  if exists(select 1 from astra_publication_status('lecture-note'))
      or exists(select 1 from astra_publish_note('lecture-note', 1))
      or astra_unpublish_note('lecture-note') then
    raise exception 'A different owner can manage this publication';
  end if;
end;
$$;

set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$
declare snapshot jsonb;
begin
  if has_table_privilege('anon', 'astra_publications', 'SELECT')
      or has_table_privilege('anon', 'astra_notes', 'SELECT')
      or has_function_privilege('anon', 'astra_publication_status(text)', 'EXECUTE')
      or has_function_privilege('anon', 'astra_publish_note(text,integer,text,text,text,text)', 'EXECUTE')
      or has_function_privilege('anon', 'astra_unpublish_note(text)', 'EXECUTE') then
    raise exception 'Anonymous role can enumerate notes or manage publication state';
  end if;
  select to_jsonb(p) into snapshot
  from astra_read_publication(current_setting('astra_test.share_id')::uuid) as p;
  if snapshot->>'body' is distinct from '공개한 풀이'
      or snapshot #>> '{board,cards,0,anchor,x}' is distinct from '0.2'
      or snapshot ?| array['owner_id', 'note_id', 'attachment_key', 'original_base64'] then
    raise exception 'Snapshot contains draft data or unintended fields, or lost its anchor';
  end if;
  if exists(select 1 from astra_read_publication(null))
      or exists(select 1 from astra_read_publication_original(current_setting('astra_test.share_id')::uuid)) then
    raise exception 'Reading requires a share ID and originals are private by default';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '51a00000-0000-4000-8000-000000000001', true);
insert into storage.objects values (
  'astra-originals', '51a00000-0000-4000-8000-000000000001/lecture-note/file',
  '{"size":15,"mimetype":"application/pdf"}'
);
select * from astra_attach_original(
  'lecture-note', 1, '51a00000-0000-4000-8000-000000000001/lecture-note/file', '강의 원본.pdf'
);

do $$
declare published record;
begin
  if exists (select 1 from astra_publish_note('lecture-note', 2, 'unowned-key',
      '강의 원본.pdf', 'application/pdf', encode(convert_to('%PDF-1.5 Astra', 'UTF8'), 'base64'))) then
    raise exception 'An unrelated source was published';
  end if;
  select * into published from astra_publish_note('lecture-note', 2,
    '51a00000-0000-4000-8000-000000000001/lecture-note/file',
    '강의 원본.pdf', 'application/pdf', encode(convert_to('%PDF-1.5 Astra', 'UTF8'), 'base64'));
  if published.share_id is distinct from current_setting('astra_test.share_id')::uuid
      or published.has_original is distinct from true then
    raise exception 'Republishing changed the active share ID or failed to copy the opted-in original';
  end if;
end;
$$;

set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  snapshot jsonb;
  file_copy record;
begin
  select to_jsonb(p) into snapshot
  from astra_read_publication(current_setting('astra_test.share_id')::uuid) as p;
  if snapshot->>'body' is distinct from '아직 비공개인 풀이'
      or snapshot->>'original_name' is distinct from '강의 원본.pdf'
      or snapshot ?| array['owner_id', 'note_id', 'attachment_key', 'original_base64'] then
    raise exception 'Public metadata was not replaced or contains storage internals';
  end if;
  select * into file_copy from astra_read_publication_original(current_setting('astra_test.share_id')::uuid);
  if decode(file_copy.original_base64, 'base64') is distinct from convert_to('%PDF-1.5 Astra', 'UTF8')
      or file_copy.original_type is distinct from 'application/pdf' then
    raise exception 'The file endpoint does not return the exact opted-in copy';
  end if;
  if exists(select 1 from storage.objects where bucket_id = 'astra-originals') then
    raise exception 'Publishing a copy opened the private Storage bucket';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '51a00000-0000-4000-8000-000000000001', true);
select astra_unpublish_note('lecture-note');
select set_config('astra_test.new_share_id', (select share_id::text from astra_publish_note('lecture-note', 2)), true);

set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$
begin
  if current_setting('astra_test.share_id') = current_setting('astra_test.new_share_id')
      or exists(select 1 from astra_read_publication(current_setting('astra_test.share_id')::uuid))
      or exists(select 1 from astra_read_publication_original(current_setting('astra_test.share_id')::uuid))
      or exists(select 1 from astra_read_publication_original(current_setting('astra_test.new_share_id')::uuid)) then
    raise exception 'A revoked link or old original has been restored';
  end if;
end;
$$;

rollback;
