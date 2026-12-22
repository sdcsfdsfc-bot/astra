-- Disposable PostgreSQL schemas providing the Supabase interfaces used by the migration.
create role anon;
create role authenticated;
create schema auth;
create schema storage;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function storage.foldername(name text) returns text[] language sql immutable
as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'),1)-1] $$;
create table storage.buckets(
  id text primary key, name text not null, public boolean not null,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects(bucket_id text references storage.buckets(id), name text, metadata jsonb);
alter table storage.objects enable row level security;
grant usage on schema auth, storage to anon, authenticated;
grant select, insert, delete on storage.objects to authenticated;
grant select on storage.objects to anon;

\i /tmp/astra-migration.sql
\i /tmp/astra-migration.sql
\i /tmp/astra-source-blocks.sql
\i /tmp/astra-source-blocks.sql
\i /tmp/astra-subjects.sql
\i /tmp/astra-subjects.sql

insert into auth.users values ('25a00000-0000-4000-8000-000000000001'), ('25a00000-0000-4000-8000-000000000002');
set role authenticated;
select set_config('request.jwt.claim.sub', '25a00000-0000-4000-8000-000000000001', false);
insert into astra_subjects(name) values ('선형대수');
insert into astra_subjects(name) values ('선형대수') on conflict (owner_id, name) do nothing;
do $$
begin
  if (select count(*) from astra_subjects where name = '선형대수') <> 1 then
    raise exception 'Repeated subject creation created two subjects';
  end if;
end;
$$;
insert into astra_notes(id, title, subject) values ('my-note', '미방 필기', '미분방정식');
update astra_notes set board = jsonb_set(board, '{sourceBlocks}',
  '[{"id":"step-1","type":"math","title":"두 번째 전개","body":"x^2","page":1,"rect":{"x":0.1,"y":0.2,"w":0.3,"h":0.2}}]'::jsonb)
where id = 'my-note';
insert into storage.objects values (
  'astra-originals', '25a00000-0000-4000-8000-000000000001/my-note/file',
  '{"size":7900000,"mimetype":"application/pdf"}'
);

do $$
declare
  n astra_notes;
  deleted_count integer;
begin
  select * into n from astra_attach_original('my-note', 0, '25a00000-0000-4000-8000-000000000001/my-note/file', '원본.pdf');
  if n.revision is distinct from 1 or n.attachment_type is distinct from 'application/pdf' then
    raise exception 'File reservation failed to attach';
  end if;
  if n.board #>> '{sourceBlocks,0,body}' is distinct from 'x^2'
      or n.board #> '{sourceBlocks,0,page}' is distinct from 'null'::jsonb
      or n.board #> '{sourceBlocks,0,rect}' is distinct from 'null'::jsonb then
    raise exception 'Changing the original must detach the position and preserve the text';
  end if;
  if exists (select 1 from astra_attach_original('my-note', 0, '25a00000-0000-4000-8000-000000000001/my-note/file', '다른이름.pdf')) then
    raise exception 'Stale revision was accepted';
  end if;
  delete from storage.objects where name = n.attachment_key;
  get diagnostics deleted_count = row_count;
  if deleted_count <> 0 then raise exception 'Referenced object was deleted'; end if;
end;
$$;

select set_config('request.jwt.claim.sub', '25a00000-0000-4000-8000-000000000002', false);
do $$
begin
  if exists(select 1 from astra_notes) or exists(select 1 from storage.objects)
      or exists(select 1 from astra_subjects) then
    raise exception 'Other user can see private data';
  end if;
  begin
    insert into astra_notes(owner_id, id, title, subject) values (
      '25a00000-0000-4000-8000-000000000001', 'another-note', '다른 노트', '미방'
    );
    raise exception 'Other user can write to someone else';
  exception when insufficient_privilege then
    null;
  end;
  begin
    insert into astra_subjects(owner_id, name)
      values ('25a00000-0000-4000-8000-000000000001', '다른 사용자 과목');
    raise exception 'Other user can create someone else''s subject';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;
insert into astra_subjects(name) values ('선형대수');
reset role;

do $$
begin
  if has_table_privilege('anon', 'astra_notes', 'SELECT')
      or has_table_privilege('anon', 'astra_subjects', 'SELECT, INSERT')
      or has_function_privilege('anon', 'astra_attach_original(text,integer,text,text)', 'EXECUTE')
      or (select public from storage.buckets where id='astra-originals') then
    raise exception 'Anonymous access or a public bucket is enabled';
  end if;
end;
$$;
