create table if not exists public.astra_publications (
  owner_id uuid not null,
  note_id text not null,
  share_id uuid not null default gen_random_uuid() unique,
  title text not null,
  subject text not null,
  body text not null,
  board jsonb not null,
  revision integer not null check (revision >= 0),
  published_at timestamptz not null default now(),
  original_name text,
  original_type text,
  original_base64 text,
  primary key (owner_id, note_id),
  foreign key (owner_id, note_id) references public.astra_notes(owner_id, id) on delete cascade
);

alter table public.astra_publications enable row level security;
revoke all on public.astra_publications from public, anon, authenticated;

do $$
declare
  legacy_constraint name;
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.astra_publications'::regclass
      and conname = 'astra_publications_original_size'
  ) then
    alter table public.astra_publications add constraint astra_publications_original_size check (
      (original_name is null and original_type is null and original_base64 is null)
        or (
          original_name is not null and original_type is not null and original_base64 is not null
          and char_length(original_name) between 1 and 170
          and original_type in ('image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf')
          and octet_length(original_base64) between 4 and 10666668
          and mod(octet_length(original_base64), 4) = 0
          -- Without padding the longest encoding would decode to 8,000,001 bytes.
          and (octet_length(original_base64) < 10666668 or right(original_base64, 1) = '=')
          and original_base64 ~ '^[A-Za-z0-9+/]+={0,2}$'
        )
    );
  end if;

  -- The first draft used an unnamed CHECK with a 4 MB encoded limit.
  for legacy_constraint in
    select conname from pg_catalog.pg_constraint
    where conrelid = 'public.astra_publications'::regclass and contype = 'c'
      and pg_catalog.pg_get_constraintdef(oid) like '%char_length(original_base64)%'
      and pg_catalog.pg_get_constraintdef(oid) ~ '(^|[^0-9])4000000([^0-9]|$)'
  loop
    execute format('alter table public.astra_publications drop constraint %I', legacy_constraint);
  end loop;
end;
$$;

create or replace function public.astra_publication_board(draft_board jsonb)
returns jsonb
language sql immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', card->'id', 'title', card->'title', 'text', card->'text', 'color', card->'color',
        'x', card->'x', 'y', card->'y', 'w', card->'w', 'h', card->'h'
      ) order by position)
      from jsonb_array_elements(case when jsonb_typeof(draft_board->'cards') = 'array'
        then draft_board->'cards' else '[]'::jsonb end) with ordinality as cards(card, position)
      where jsonb_typeof(card->'id') = 'string'
        and jsonb_typeof(card->'title') = 'string'
        and jsonb_typeof(card->'text') = 'string'
        and jsonb_typeof(card->'color') = 'string'
        and jsonb_typeof(card->'x') = 'number' and jsonb_typeof(card->'y') = 'number'
        and jsonb_typeof(card->'w') = 'number' and jsonb_typeof(card->'h') = 'number'
    ), '[]'::jsonb),
    'edges', coalesce((
      select jsonb_agg(jsonb_build_object('from', edge->'from', 'to', edge->'to') order by position)
      from jsonb_array_elements(case when jsonb_typeof(draft_board->'edges') = 'array'
        then draft_board->'edges' else '[]'::jsonb end) with ordinality as edges(edge, position)
      where jsonb_typeof(edge->'from') = 'string' and jsonb_typeof(edge->'to') = 'string'
    ), '[]'::jsonb),
    'strokes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'color', stroke->'color',
        'points', coalesce((
          select jsonb_agg(point order by point_position)
          from jsonb_array_elements(case when jsonb_typeof(stroke->'points') = 'array'
            then stroke->'points' else '[]'::jsonb end) with ordinality as points(point, point_position)
          where case when jsonb_typeof(point) = 'array' then jsonb_array_length(point) = 2 else false end
            and jsonb_typeof(point->0) = 'number' and jsonb_typeof(point->1) = 'number'
        ), '[]'::jsonb)
      ) order by position)
      from jsonb_array_elements(case when jsonb_typeof(draft_board->'strokes') = 'array'
        then draft_board->'strokes' else '[]'::jsonb end) with ordinality as strokes(stroke, position)
      where jsonb_typeof(stroke->'color') = 'string'
    ), '[]'::jsonb),
    'sourceBlocks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', block->'id', 'type', block->'type', 'title', block->'title', 'body', block->'body',
        'page', case when jsonb_typeof(block->'page') = 'number' then block->'page' end,
        'rect', case when
          jsonb_typeof(block->'rect'->'x') = 'number' and jsonb_typeof(block->'rect'->'y') = 'number'
          and jsonb_typeof(block->'rect'->'w') = 'number' and jsonb_typeof(block->'rect'->'h') = 'number'
        then jsonb_build_object('x', block->'rect'->'x', 'y', block->'rect'->'y',
          'w', block->'rect'->'w', 'h', block->'rect'->'h') end
      ) order by position)
      from jsonb_array_elements(case when jsonb_typeof(draft_board->'sourceBlocks') = 'array'
        then draft_board->'sourceBlocks' else '[]'::jsonb end) with ordinality as source_blocks(block, position)
      where jsonb_typeof(block->'id') = 'string' and jsonb_typeof(block->'type') = 'string'
        and jsonb_typeof(block->'title') = 'string' and jsonb_typeof(block->'body') = 'string'
    ), '[]'::jsonb)
  );
$$;
revoke all on function public.astra_publication_board(jsonb) from public, anon, authenticated;

create or replace function public.astra_publication_status(note_key text)
returns table (share_id uuid, revision integer, published_at timestamptz, has_original boolean)
language sql stable
security definer
set search_path = ''
as $$
  select p.share_id, p.revision, p.published_at, p.original_type is not null
  from public.astra_notes as n
  left join public.astra_publications as p on p.owner_id = n.owner_id and p.note_id = n.id
  where n.owner_id = (select auth.uid()) and n.id = note_key;
$$;

create or replace function public.astra_publish_note(
  note_key text, exact_revision integer, source_key text default null,
  source_name text default null, source_type text default null, source_base64 text default null
)
returns table (share_id uuid, revision integer, published_at timestamptz, has_original boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft public.astra_notes%rowtype;
begin
  select n.* into draft
  from public.astra_notes as n
  where n.owner_id = (select auth.uid()) and n.id = note_key and n.revision = exact_revision
  for update;
  if not found then
    return;
  end if;
  if source_base64 is not null and (
    source_key is distinct from draft.attachment_key
    or case when draft.attachment_key is null
      then draft.id <> 'frobenius' or source_type is distinct from 'image/png'
      else source_type is distinct from draft.attachment_type
    end
  ) then
    return;
  end if;

  return query
  with saved as (
    insert into public.astra_publications as p
      (owner_id, note_id, title, subject, body, board, revision, published_at, original_name, original_type, original_base64)
    values (draft.owner_id, draft.id, draft.title, draft.subject, draft.body, public.astra_publication_board(draft.board),
      draft.revision, clock_timestamp(), source_name, source_type, source_base64)
    on conflict (owner_id, note_id) do update set
      title = excluded.title, subject = excluded.subject, body = excluded.body, board = excluded.board,
      revision = excluded.revision, published_at = excluded.published_at,
      original_name = excluded.original_name, original_type = excluded.original_type, original_base64 = excluded.original_base64
    returning p.share_id, p.revision, p.published_at, p.original_type
  )
  select saved.share_id, saved.revision, saved.published_at, saved.original_type is not null from saved;
end;
$$;

create or replace function public.astra_unpublish_note(note_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.astra_notes as n
    where n.owner_id = (select auth.uid()) and n.id = note_key for update;
  if not found then
    return false;
  end if;
  delete from public.astra_publications as p where p.owner_id = (select auth.uid()) and p.note_id = note_key;
  return true;
end;
$$;

create or replace function public.astra_read_publication(share_key uuid)
returns table (
  share_id uuid, title text, subject text, body text, board jsonb, revision integer,
  published_at timestamptz, original_name text, original_type text
)
language sql stable strict
security definer
set search_path = ''
as $$
  select p.share_id, p.title, p.subject, p.body, public.astra_publication_board(p.board), p.revision,
    p.published_at, p.original_name, p.original_type
  from public.astra_publications as p where p.share_id = share_key;
$$;

create or replace function public.astra_read_publication_original(share_key uuid)
returns table (original_name text, original_type text, original_base64 text)
language sql stable strict
security definer
set search_path = ''
as $$
  select p.original_name, p.original_type, p.original_base64
  from public.astra_publications as p
  where p.share_id = share_key and p.original_base64 is not null;
$$;

revoke all on function public.astra_publication_status(text) from public, anon, authenticated;
revoke all on function public.astra_publish_note(text,integer,text,text,text,text) from public, anon, authenticated;
revoke all on function public.astra_unpublish_note(text) from public, anon, authenticated;
revoke all on function public.astra_read_publication(uuid) from public, anon, authenticated;
revoke all on function public.astra_read_publication_original(uuid) from public, anon, authenticated;
grant execute on function public.astra_publication_status(text) to authenticated;
grant execute on function public.astra_publish_note(text,integer,text,text,text,text) to authenticated;
grant execute on function public.astra_unpublish_note(text) to authenticated;
grant execute on function public.astra_read_publication(uuid) to anon, authenticated;
grant execute on function public.astra_read_publication_original(uuid) to anon, authenticated;
