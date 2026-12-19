-- HOLA PEOPLE private chat image storage
-- Run this once in the Supabase SQL Editor.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-images',
  'chat-images',
  false,
  5242880,
  array['image/jpeg','image/png','image/webp','image/gif']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif'];

drop policy if exists "Chat participants can upload chat images" on storage.objects;
create policy "Chat participants can upload chat images"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'chat-images'
  and (storage.foldername(name))[2] = auth.uid()::text
  and exists (
    select 1 from public.conversations c
    where c.id::text = (storage.foldername(name))[1]
      and c.status = 'active'
      and (c.user_a = auth.uid() or c.user_b = auth.uid())
  )
);

drop policy if exists "Chat participants can read chat images" on storage.objects;
create policy "Chat participants can read chat images"
on storage.objects for select to authenticated
using (
  bucket_id = 'chat-images'
  and exists (
    select 1 from public.conversations c
    where c.id::text = (storage.foldername(name))[1]
      and (c.user_a = auth.uid() or c.user_b = auth.uid())
  )
);
