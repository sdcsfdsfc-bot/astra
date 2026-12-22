create table if not exists public.astra_notes (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (id ~ '^[a-z0-9-]{1,55}$'),
  title text not null check (char_length(title) between 1 and 130),
  subject text not null check (char_length(subject) between 1 and 50),
  body text not null default '' check (char_length(body) <= 100000),
  board jsonb not null default '{"cards":[],"edges":[],"strokes":[]}'::jsonb,
  attachment_key text,
  attachment_name text,
  attachment_type text,
  revision integer not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now(),
  primary key (owner_id, id),
  check (attachment_key is null or starts_with(attachment_key, owner_id::text || '/' || id || '/'))
);

create index if not exists astra_notes_owner_updated on public.astra_notes (owner_id, updated_at desc);
alter table public.astra_notes enable row level security;
revoke all on public.astra_notes from anon, authenticated;
grant select, insert, update on public.astra_notes to authenticated;

drop policy if exists astra_read on public.astra_notes;
create policy astra_read on public.astra_notes for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists astra_create on public.astra_notes;
create policy astra_create on public.astra_notes for insert to authenticated with check ((select auth.uid()) = owner_id);
drop policy if exists astra_update on public.astra_notes;
create policy astra_update on public.astra_notes for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('astra-originals', 'astra-originals', false, 8000000, array['image/png','image/jpeg','image/webp','image/gif','application/pdf'])
on conflict (id) do update set
  public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists astra_file_read on storage.objects;
create policy astra_file_read on storage.objects for select to authenticated
  using (bucket_id = 'astra-originals' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists astra_file_create on storage.objects;
create policy astra_file_create on storage.objects for insert to authenticated
  with check (
    bucket_id = 'astra-originals' and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.astra_notes
      where owner_id = (select auth.uid()) and id = (storage.foldername(name))[2]
    )
  );
drop policy if exists astra_file_delete on storage.objects;
create policy astra_file_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'astra-originals' and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (
      select 1 from public.astra_notes where owner_id = (select auth.uid()) and attachment_key = name
    )
  );

create or replace function public.astra_attach_original(note_id text, old_revision integer, file_key text, file_name text)
returns setof public.astra_notes
language sql
security invoker
set search_path = ''
as $$
  update public.astra_notes as n
    set attachment_key = file_key, attachment_name = file_name,
        attachment_type = o.metadata->>'mimetype', revision = n.revision + 1, updated_at = now()
    from storage.objects as o
    where n.owner_id = (select auth.uid()) and n.id = note_id and n.revision = old_revision
      and starts_with(file_key, n.owner_id::text || '/' || n.id || '/')
      and o.bucket_id = 'astra-originals' and o.name = file_key
      and o.metadata->>'mimetype' in ('image/png','image/jpeg','image/webp','image/gif','application/pdf')
      and (o.metadata->>'size')::bigint between 1 and 8000000
  returning n.*;
$$;
revoke all on function public.astra_attach_original(text,integer,text,text) from public, anon;
grant execute on function public.astra_attach_original(text,integer,text,text) to authenticated;
