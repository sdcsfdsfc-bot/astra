-- Changing the original invalidates page/region coordinates while preserving the authored blocks.
create or replace function public.astra_attach_original(note_id text, old_revision integer, file_key text, file_name text)
returns setof public.astra_notes
language sql
security invoker
set search_path = ''
as $$
  update public.astra_notes as n
    set attachment_key = file_key, attachment_name = file_name,
        attachment_type = o.metadata->>'mimetype', revision = n.revision + 1, updated_at = now(),
        board = case when jsonb_typeof(n.board->'sourceBlocks') = 'array' then
          jsonb_set(n.board, '{sourceBlocks}', coalesce((
            select jsonb_agg(block || '{"page":null,"rect":null}'::jsonb order by position)
            from jsonb_array_elements(n.board->'sourceBlocks') with ordinality as p(block, position)
          ), '[]'::jsonb))
        else n.board end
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
