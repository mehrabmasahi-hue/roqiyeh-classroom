-- 001_schema.sql — جدول‌ها، توابع کمکی و تریگرها
-- قابل اجرای مجدد (idempotent). در Supabase > SQL Editor اجرا شود.
begin;

create extension if not exists pgcrypto;

do $$ begin
  create type user_role as enum ('admin','teacher','student');
exception when duplicate_object then null; end $$;
do $$ begin
  create type attendance_status as enum ('pending','present','late','absent','needs_review');
exception when duplicate_object then null; end $$;
do $$ begin
  create type question_status as enum ('waiting','selected','done','cancelled');
exception when duplicate_object then null; end $$;

create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- profiles ----------
create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role user_role not null default 'student',
  full_name text not null default '' check (char_length(full_name) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists teachers (
  id uuid primary key references profiles(id) on delete cascade,
  bio text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists students (
  id uuid primary key references profiles(id) on delete cascade,
  grade text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

-- هر کاربر جدید همیشه «دانش‌آموز» است؛ نقش از metadata کلاینت خوانده نمی‌شود.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, role, full_name)
  values (new.id, 'student', left(coalesce(nullif(new.raw_user_meta_data->>'full_name',''), nullif(new.raw_user_meta_data->>'display_name',''), ''), 80))
  on conflict (id) do nothing;
  insert into students(id) values (new.id) on conflict do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- ---------- توابع نقش ----------
create or replace function current_role_name() returns user_role
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid() $$;
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' from profiles where id = auth.uid()), false) $$;

-- ---------- classrooms ----------
create table if not exists classrooms (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references profiles(id) on delete restrict,
  title text not null check (char_length(title) between 1 and 100),
  join_code text not null unique default upper(substr(encode(gen_random_bytes(5),'hex'),1,8)),
  chat_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists classrooms_teacher_idx on classrooms(teacher_id);

create table if not exists classroom_members (
  classroom_id uuid not null references classrooms(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (classroom_id, user_id)
);
create index if not exists cm_user_idx on classroom_members(user_id);

create or replace function is_teacher_of(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from classrooms where id = c and teacher_id = auth.uid())
      or coalesce((select role = 'admin' from profiles where id = auth.uid()), false) $$;
create or replace function is_member_of(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_teacher_of(c) or exists(select 1 from classroom_members where classroom_id = c and user_id = auth.uid()) $$;

create table if not exists classroom_sessions (
  id uuid primary key default gen_random_uuid(),
  classroom_id uuid not null references classrooms(id) on delete cascade,
  started_by uuid not null references profiles(id),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  board_state jsonb not null default '{"doc":null,"page":1,"zoom":1}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cs_class_idx on classroom_sessions(classroom_id, started_at desc);
create unique index if not exists one_open_session_per_class on classroom_sessions(classroom_id) where ended_at is null;

-- ---------- چت ----------
create table if not exists chat_messages (
  id uuid primary key default gen_random_uuid(),
  classroom_id uuid not null references classrooms(id) on delete cascade,
  sender_id uuid not null references profiles(id) on delete cascade,
  recipient_id uuid references profiles(id) on delete cascade, -- null = عمومی
  body text not null default '',
  file_path text, file_name text, file_type text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chat_has_content check (char_length(body) <= 1000 and (char_length(body) >= 1 or file_path is not null))
);
create index if not exists chat_class_idx on chat_messages(classroom_id, created_at desc);

-- ---------- حضور و غیاب ----------
create table if not exists attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  classroom_id uuid not null references classrooms(id) on delete cascade,
  session_id uuid not null references classroom_sessions(id) on delete cascade,
  started_by uuid not null references profiles(id),
  started_at timestamptz not null default now(),
  camera_opens_at timestamptz not null default (now() + interval '10 seconds'),
  deadline_at timestamptz not null default (now() + interval '10 minutes'),
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists att_sess_idx on attendance_sessions(classroom_id, started_at desc);

create table if not exists attendance_records (
  id uuid primary key default gen_random_uuid(),
  attendance_id uuid not null references attendance_sessions(id) on delete cascade,
  student_id uuid not null references profiles(id) on delete cascade,
  status attendance_status not null default 'pending',
  declared_at timestamptz,          -- دانش‌آموز اعلام کرد «حاضرم»؛ هنوز قطعی نیست
  confirmed_at timestamptz,
  confirmed_by uuid references profiles(id),
  correction_note text,             -- اصلاح بعد از مهلت فقط با توضیح
  corrected_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (attendance_id, student_id)
);
create index if not exists att_rec_student_idx on attendance_records(student_id);

-- ---------- درخواست پرسش ----------
create table if not exists question_requests (
  id uuid primary key default gen_random_uuid(),
  classroom_id uuid not null references classrooms(id) on delete cascade,
  session_id uuid references classroom_sessions(id) on delete set null,
  student_id uuid not null references profiles(id) on delete cascade,
  status question_status not null default 'waiting',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists qr_class_idx on question_requests(classroom_id, status);
create unique index if not exists one_waiting_per_student on question_requests(classroom_id, student_id) where status in ('waiting','selected');

-- ---------- رویدادها ----------
create table if not exists classroom_events (
  id bigint generated always as identity primary key,
  classroom_id uuid not null references classrooms(id) on delete cascade,
  session_id uuid references classroom_sessions(id) on delete set null,
  actor_id uuid references profiles(id),
  kind text not null check (char_length(kind) <= 60),
  payload jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ev_class_idx on classroom_events(classroom_id, created_at desc);

-- ---------- تخته و PDF ----------
create table if not exists board_documents (
  id uuid primary key default gen_random_uuid(),
  classroom_id uuid not null references classrooms(id) on delete cascade,
  uploaded_by uuid not null references profiles(id),
  title text not null,
  storage_path text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bd_class_idx on board_documents(classroom_id);

create table if not exists board_annotations (
  id bigint generated always as identity primary key,
  classroom_id uuid not null references classrooms(id) on delete cascade,
  session_id uuid not null references classroom_sessions(id) on delete cascade,
  document_id uuid references board_documents(id) on delete cascade, -- null = تخته سیاه
  page int not null default 1,
  stroke_id uuid not null,
  author_id uuid not null references profiles(id),
  op text not null check (op in ('stroke','clear','undo')),
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ba_sess_idx on board_annotations(session_id, id);

-- ---------- پخش زنده ----------
create table if not exists live_streams (
  id uuid primary key default gen_random_uuid(),
  classroom_id uuid not null references classrooms(id) on delete cascade,
  session_id uuid references classroom_sessions(id) on delete set null,
  started_by uuid not null references profiles(id),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  is_recorded boolean not null default false, -- ضبط پیاده‌سازی نشده؛ همیشه false
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists one_live_per_class on live_streams(classroom_id) where ended_at is null;

-- ---------- مجوزهای موقت ----------
create table if not exists user_permissions (
  classroom_id uuid not null references classrooms(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  can_draw boolean not null default false,
  can_speak boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (classroom_id, user_id)
);

-- updated_at
do $$ declare t text; begin
  foreach t in array array['profiles','teachers','students','classrooms','classroom_sessions','chat_messages',
    'attendance_sessions','attendance_records','question_requests','classroom_events','board_documents',
    'board_annotations','live_streams','user_permissions'] loop
    execute format('drop trigger if exists trg_upd on %I; create trigger trg_upd before update on %I for each row execute function set_updated_at()', t, t);
  end loop; end $$;

commit;
