create table if not exists public.class_lessons (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 120),
  file_path text not null unique,
  original_name text not null,
  created_at timestamptz not null default now()
);
alter table public.class_lessons enable row level security;
drop policy if exists "class lessons are publicly readable" on public.class_lessons;
create policy "class lessons are publicly readable"
on public.class_lessons for select to anon, authenticated using (true);
grant select on public.class_lessons to anon, authenticated;
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('class-lessons','class-lessons',true,8388608,array['text/html','application/octet-stream'])
on conflict (id) do update set public=true,file_size_limit=8388608,
allowed_mime_types=array['text/html','application/octet-stream'];
-- هیچ مجوز نوشتن عمومی ساخته نمی‌شود؛ فقط Edge Function با service role می‌تواند بارگذاری کند.
