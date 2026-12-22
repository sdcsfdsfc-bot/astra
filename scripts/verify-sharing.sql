-- Run after verify-supabase.sql with migration 0002 mounted at this path.
\i /tmp/astra-publications.sql
-- Emulate the unnamed validator on a database that installed the earlier draft.
alter table astra_publications drop constraint astra_publications_original_size;
alter table astra_publications add check (char_length(original_base64) <= 4000000);
\i /tmp/astra-publications.sql
\i /tmp/astra-publications.sql

begin;
insert into auth.users values ('51a00000-0000-4000-8000-000000000001'), ('51a00000-0000-4000-8000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub', '51a00000-0000-4000-8000-000000000001', true);
insert into astra_notes (id, title, subject, body, board) values
  ('lecture-note', '함수열', '해석학', '공개한 풀이', '{
    "privateContext":{"internal":"reserved"},
    "cards":[
      {"id":"two","title":"두 번째","text":"요약","color":"sand","x":90.5,"y":14,"w":130,"h":160,"privateContext":"reserved"},
      {"id":"one","title":"첫 번째","text":"풀이","color":"mint","x":20,"y":200,"w":171,"h":80,"anchor":{"internal":"reserved"}}
    ],
    "edges":[{"from":"two","to":"one","privateContext":"reserved"}],
    "strokes":[{"color":"#21614f","points":[[0,1],[2.5,3]],"privateContext":"reserved"}],
    "sourceBlocks":[
      {"id":"z","type":"math","title":"수식","body":"x=1","page":1,"rect":{"x":0.2,"y":0.5,"w":0.4,"h":0.25,"internal":"reserved"},"privateContext":"reserved"},
      {"id":"a","type":"text","title":"설명","body":"공개할 설명","page":null,"rect":null}
    ]
  }'),
  ('legacy-note', '이전 노트', '해석학', '', '{"cards":{"privateContext":"reserved"},"edges":null,"strokes":false}');

select set_config('astra_test.expected_board', '{
  "cards":[
    {"id":"two","title":"두 번째","text":"요약","color":"sand","x":90.5,"y":14,"w":130,"h":160},
    {"id":"one","title":"첫 번째","text":"풀이","color":"mint","x":20,"y":200,"w":171,"h":80}
  ],
  "edges":[{"from":"two","to":"one"}],
  "strokes":[{"color":"#21614f","points":[[0,1],[2.5,3]]}],
  "sourceBlocks":[
    {"id":"z","type":"math","title":"수식","body":"x=1","page":1,"rect":{"x":0.2,"y":0.5,"w":0.4,"h":0.25}},
    {"id":"a","type":"text","title":"설명","body":"공개할 설명","page":null,"rect":null}
  ]
}', true);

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
select set_config('astra_test.legacy_share_id', (select share_id::text from astra_publish_note('legacy-note', 0)), true);
update astra_notes set body = '아직 비공개인 풀이', revision = 1 where id = 'lecture-note';

reset role;
do $$
begin
  if (select p.board from astra_publications as p where p.share_id = current_setting('astra_test.share_id')::uuid)
      is distinct from current_setting('astra_test.expected_board')::jsonb then
    raise exception 'The stored snapshot copied private board data or lost renderer geometry/order';
  end if;
end;
$$;
-- Model a publication persisted before projection was added.
update astra_publications set board = board || '{"legacyPrivateContext":"reserved"}'::jsonb
  where share_id = current_setting('astra_test.share_id')::uuid;

set local role authenticated;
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
      or has_function_privilege('anon', 'astra_publication_board(jsonb)', 'EXECUTE')
      or has_function_privilege('anon', 'astra_publication_status(text)', 'EXECUTE')
      or has_function_privilege('anon', 'astra_publish_note(text,integer,text,text,text,text)', 'EXECUTE')
      or has_function_privilege('anon', 'astra_unpublish_note(text)', 'EXECUTE') then
    raise exception 'Anonymous role can enumerate notes or manage publication state';
  end if;
  select to_jsonb(p) into snapshot
  from astra_read_publication(current_setting('astra_test.share_id')::uuid) as p;
  if snapshot->>'body' is distinct from '공개한 풀이'
      or snapshot->'board' is distinct from current_setting('astra_test.expected_board')::jsonb
      or snapshot ?| array['owner_id', 'note_id', 'attachment_key', 'original_base64'] then
    raise exception 'Snapshot contains draft data or unexpected board fields, or lost renderer geometry/order';
  end if;
  if (select board from astra_read_publication(current_setting('astra_test.legacy_share_id')::uuid))
      is distinct from '{"cards":[],"edges":[],"strokes":[],"sourceBlocks":[]}'::jsonb then
    raise exception 'Legacy boards did not get valid empty arrays';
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
do $$
declare
  at_limit text := 'JVBERi0g' || repeat('A', 10666659) || '=';
  failure_constraint text;
  published record;
begin
  select * into published from astra_publish_note('lecture-note', 2,
    '51a00000-0000-4000-8000-000000000001/lecture-note/file',
    '8 MB original.pdf', 'application/pdf', at_limit);
  if published.has_original is distinct from true
      or (select octet_length(decode(original_base64, 'base64'))
        from astra_read_publication_original(published.share_id)) is distinct from 8000000 then
    raise exception 'The 8 MB boundary did not survive publishing and reading';
  end if;
  begin
    perform astra_publish_note('lecture-note', 2,
      '51a00000-0000-4000-8000-000000000001/lecture-note/file',
      'Oversized original.pdf', 'application/pdf', left(at_limit, -1) || 'A');
    raise exception 'An 8,000,001-byte original was accepted at the padded base64 length';
  exception when check_violation then
    get stacked diagnostics failure_constraint = constraint_name;
    if failure_constraint is distinct from 'astra_publications_original_size' then
      raise exception 'Unexpected size validator %', failure_constraint;
    end if;
  end;
end;
$$;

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
