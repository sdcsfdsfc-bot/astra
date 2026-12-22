begin;

create table if not exists public.astra_subjects (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 50 and name = btrim(name)),
  primary key (owner_id, name)
);

alter table public.astra_subjects enable row level security;
revoke all on public.astra_subjects from anon, authenticated;
grant select, insert on public.astra_subjects to authenticated;

drop policy if exists astra_subject_read on public.astra_subjects;
create policy astra_subject_read on public.astra_subjects for select to authenticated
  using ((select auth.uid()) = owner_id);

drop policy if exists astra_subject_create on public.astra_subjects;
create policy astra_subject_create on public.astra_subjects for insert to authenticated
  with check ((select auth.uid()) = owner_id);

commit;
