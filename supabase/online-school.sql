
-- Online Classroom V2 schema
-- Run once in Supabase SQL Editor. Never put service_role keys in browser code.
create extension if not exists pgcrypto;

create table if not exists public.oc_profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null default 'دانش‌آموز',
 role text not null default 'student' check (role in ('student','teacher','admin')),
 created_at timestamptz not null default now()
);
create table if not exists public.oc_rooms (
 id uuid primary key default gen_random_uuid(),
 name text not null check (char_length(name) between 2 and 100),
 created_by uuid not null references auth.users(id),
 invite_code text unique default upper(substr(encode(gen_random_bytes(6),'hex'),1,10)),
 created_at timestamptz not null default now()
);
alter table public.oc_rooms add column if not exists invite_code text unique default upper(substr(encode(gen_random_bytes(6),'hex'),1,10));

create table if not exists public.oc_members (
 room_id uuid not null references public.oc_rooms(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 role text not null default 'student' check (role in ('student','teacher')),
 joined_at timestamptz not null default now(),
 primary key(room_id,user_id)
);
create table if not exists public.oc_messages (
 id uuid primary key default gen_random_uuid(),
 room_id uuid not null references public.oc_rooms(id) on delete cascade,
 user_id uuid not null references auth.users(id),
 sender_name text,
 body text not null default '',
 file_path text,
 file_name text,
 file_type text,
 created_at timestamptz not null default now(),
 constraint oc_message_content check (char_length(body)<=5000 or file_path is not null)
);
create table if not exists public.oc_board (
 room_id uuid primary key references public.oc_rooms(id) on delete cascade,
 strokes jsonb not null default '[]'::jsonb,
 updated_by uuid references auth.users(id),
 updated_at timestamptz not null default now()
);
create table if not exists public.oc_attendance (
 id uuid primary key default gen_random_uuid(),
 room_id uuid not null references public.oc_rooms(id) on delete cascade,
 user_id uuid not null references auth.users(id),
 student_name text,
 status text not null default 'present' check(status in ('present','session','late','absent','review')),
 created_at timestamptz not null default now(),
 unique(room_id,user_id)
);

create or replace function public.oc_is_member(rid uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.oc_members m where m.room_id=rid and m.user_id=auth.uid()) $$;
create or replace function public.oc_is_teacher(rid uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.oc_members m where m.room_id=rid and m.user_id=auth.uid() and m.role='teacher') $$;

create or replace function public.oc_join_room(invite_code_input text)
returns text language plpgsql security definer set search_path=public
as $$
declare target public.oc_rooms%rowtype;
begin
 if auth.uid() is null then raise exception 'ابتدا وارد حساب شوید'; end if;
 select * into target from public.oc_rooms where invite_code=upper(trim(invite_code_input));
 if target.id is null then raise exception 'کد دعوت معتبر نیست'; end if;
 insert into public.oc_members(room_id,user_id,role)
 values(target.id,auth.uid(),'student') on conflict(room_id,user_id) do nothing;
 return target.name;
end $$;
grant execute on function public.oc_join_room(text) to authenticated;

create or replace function public.oc_new_user()
returns trigger language plpgsql security definer set search_path=public
as $$ begin
 insert into public.oc_profiles(id,display_name,role)
 values(new.id,coalesce(new.raw_user_meta_data->>'display_name',split_part(new.email,'@',1)),'student')
 on conflict(id) do nothing;
 return new;
end $$;
drop trigger if exists oc_auth_user_created on auth.users;
create trigger oc_auth_user_created after insert on auth.users
for each row execute procedure public.oc_new_user();

alter table public.oc_profiles enable row level security;
alter table public.oc_rooms enable row level security;
alter table public.oc_members enable row level security;
alter table public.oc_messages enable row level security;
alter table public.oc_board enable row level security;
alter table public.oc_attendance enable row level security;

drop policy if exists oc_profile_read on public.oc_profiles;
create policy oc_profile_read on public.oc_profiles for select to authenticated using (id=auth.uid() or exists(select 1 from oc_members a join oc_members b on a.room_id=b.room_id where a.user_id=auth.uid() and b.user_id=oc_profiles.id));

drop policy if exists oc_rooms_read on public.oc_rooms;
create policy oc_rooms_read on public.oc_rooms for select to authenticated using(public.oc_is_member(id) or created_by=auth.uid());
drop policy if exists oc_rooms_create on public.oc_rooms;
create policy oc_rooms_create on public.oc_rooms for insert to authenticated with check(created_by=auth.uid() and exists(select 1 from oc_profiles where id=auth.uid() and role in ('teacher','admin')));
drop policy if exists oc_members_read on public.oc_members;
create policy oc_members_read on public.oc_members for select to authenticated using(public.oc_is_member(room_id));
drop policy if exists oc_members_insert on public.oc_members;
create policy oc_members_insert on public.oc_members for insert to authenticated with check(
 (user_id=auth.uid() and role='teacher' and exists(select 1 from oc_rooms r where r.id=room_id and r.created_by=auth.uid()))
 or exists(select 1 from oc_profiles where id=auth.uid() and role='admin')
 or public.oc_is_teacher(room_id)
);
drop policy if exists oc_messages_read on public.oc_messages;
create policy oc_messages_read on public.oc_messages for select to authenticated using(public.oc_is_member(room_id));
drop policy if exists oc_messages_insert on public.oc_messages;
create policy oc_messages_insert on public.oc_messages for insert to authenticated with check(user_id=auth.uid() and public.oc_is_member(room_id) and (char_length(body)<=5000));
drop policy if exists oc_board_read on public.oc_board;
create policy oc_board_read on public.oc_board for select to authenticated using(public.oc_is_member(room_id));
drop policy if exists oc_board_write on public.oc_board;
create policy oc_board_write on public.oc_board for all to authenticated using(public.oc_is_member(room_id)) with check(public.oc_is_member(room_id) and updated_by=auth.uid());
drop policy if exists oc_attendance_read on public.oc_attendance;
create policy oc_attendance_read on public.oc_attendance for select to authenticated using(public.oc_is_member(room_id));
drop policy if exists oc_attendance_write on public.oc_attendance;
create policy oc_attendance_write on public.oc_attendance for insert to authenticated with check(public.oc_is_member(room_id) and user_id=auth.uid());
drop policy if exists oc_attendance_update_self on public.oc_attendance;
create policy oc_attendance_update_self on public.oc_attendance for update to authenticated using(user_id=auth.uid() or public.oc_is_teacher(room_id)) with check(public.oc_is_member(room_id));

-- Private bucket for classroom attachments.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('oc-class-files','oc-class-files',false,52428800,array['image/*','audio/*','video/*','application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict(id) do nothing;
drop policy if exists oc_files_upload on storage.objects;
create policy oc_files_upload on storage.objects for insert to authenticated
with check(bucket_id='oc-class-files' and (storage.foldername(name))[1] in (select room_id::text from public.oc_members where user_id=auth.uid()));
drop policy if exists oc_files_read on storage.objects;
create policy oc_files_read on storage.objects for select to authenticated
using(bucket_id='oc-class-files' and (storage.foldername(name))[1] in (select room_id::text from public.oc_members where user_id=auth.uid()));

-- Realtime: enable tables in Dashboard > Database > Replication if not already enabled.
do $$ begin
 alter publication supabase_realtime add table public.oc_messages;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
 alter publication supabase_realtime add table public.oc_board;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
 alter publication supabase_realtime add table public.oc_attendance;
exception when duplicate_object then null; when undefined_object then null; end $$;

-- IMPORTANT: promote only the real teacher account after confirming its auth.users UUID:
-- update public.oc_profiles set role='teacher' where id='YOUR_TEACHER_AUTH_UUID';


-- CLASSROOM PRIVATE MESSAGES V1
create table if not exists public.oc_direct_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.oc_rooms(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);

alter table public.oc_direct_messages enable row level security;

drop policy if exists "oc_dm_select" on public.oc_direct_messages;
create policy "oc_dm_select" on public.oc_direct_messages
for select to authenticated
using (
  auth.uid() = sender_id or auth.uid() = recipient_id
);

drop policy if exists "oc_dm_insert" on public.oc_direct_messages;
create policy "oc_dm_insert" on public.oc_direct_messages
for insert to authenticated
with check (
  auth.uid() = sender_id
  and sender_id <> recipient_id
  and exists (
    select 1 from public.oc_members m
    where m.room_id = oc_direct_messages.room_id
      and m.user_id = auth.uid()
  )
  and exists (
    select 1 from public.oc_members m
    where m.room_id = oc_direct_messages.room_id
      and m.user_id = recipient_id
  )
);

create index if not exists oc_dm_room_time
on public.oc_direct_messages(room_id, created_at);
