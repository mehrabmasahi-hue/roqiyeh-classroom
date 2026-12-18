-- 002_rls_rpc.sql — RLS، توابع امن (RPC)، Storage و Realtime
-- ابتدا 001_schema.sql را اجرا کنید.
begin;

-- ---------- محافظ نقش ----------
create or replace function protect_role() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role and auth.uid() is not null and not is_admin() then
    raise exception 'تغییر نقش مجاز نیست';
  end if;
  return new;
end $$;
drop trigger if exists trg_protect_role on profiles;
create trigger trg_protect_role before update on profiles for each row execute function protect_role();

create or replace function shares_classroom(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from classrooms c where c.teacher_id = auth.uid()
           and (c.teacher_id = u or exists(select 1 from classroom_members m where m.classroom_id = c.id and m.user_id = u)))
      or exists(select 1 from classroom_members me join classrooms c on c.id = me.classroom_id
           where me.user_id = auth.uid()
           and (c.teacher_id = u or exists(select 1 from classroom_members m2 where m2.classroom_id = c.id and m2.user_id = u))) $$;

-- زمان سرور برای همگام‌سازی ساعت (شمارش معکوس حضور و غیاب)
create or replace function server_now() returns timestamptz language sql stable as $$ select now() $$;
grant execute on function server_now() to authenticated;

-- ---------- فعال‌سازی RLS ----------
do $$ declare t text; begin
  foreach t in array array['profiles','teachers','students','classrooms','classroom_members','classroom_sessions',
   'chat_messages','attendance_sessions','attendance_records','question_requests','classroom_events',
   'board_documents','board_annotations','live_streams','user_permissions'] loop
    execute format('alter table %I enable row level security', t);
  end loop; end $$;

-- profiles
drop policy if exists p_sel on profiles; drop policy if exists p_upd on profiles;
create policy p_sel on profiles for select to authenticated
  using (id = auth.uid() or is_admin() or shares_classroom(id));
create policy p_upd on profiles for update to authenticated
  using (id = auth.uid() or is_admin()) with check (id = auth.uid() or is_admin());
drop policy if exists t_sel on teachers; drop policy if exists s_sel on students;
create policy t_sel on teachers for select to authenticated using (id = auth.uid() or is_admin());
create policy s_sel on students for select to authenticated using (id = auth.uid() or is_admin() or shares_classroom(id));

-- classrooms
drop policy if exists c_sel on classrooms; drop policy if exists c_ins on classrooms;
drop policy if exists c_upd on classrooms; drop policy if exists c_del on classrooms;
create policy c_sel on classrooms for select to authenticated using (is_member_of(id));
create policy c_ins on classrooms for insert to authenticated
  with check (teacher_id = auth.uid() and current_role_name() in ('teacher','admin'));
create policy c_upd on classrooms for update to authenticated using (is_teacher_of(id)) with check (is_teacher_of(id));
create policy c_del on classrooms for delete to authenticated using (is_teacher_of(id));

-- members
drop policy if exists m_sel on classroom_members; drop policy if exists m_del on classroom_members;
create policy m_sel on classroom_members for select to authenticated using (user_id = auth.uid() or is_teacher_of(classroom_id));
create policy m_del on classroom_members for delete to authenticated using (is_teacher_of(classroom_id));

-- sessions
drop policy if exists s_sel2 on classroom_sessions; drop policy if exists s_upd2 on classroom_sessions;
create policy s_sel2 on classroom_sessions for select to authenticated using (is_member_of(classroom_id));
create policy s_upd2 on classroom_sessions for update to authenticated using (is_teacher_of(classroom_id)) with check (is_teacher_of(classroom_id));

-- chat
drop policy if exists ch_sel on chat_messages; drop policy if exists ch_ins on chat_messages; drop policy if exists ch_del on chat_messages;
create policy ch_sel on chat_messages for select to authenticated using (
  is_member_of(classroom_id) and (recipient_id is null or sender_id = auth.uid() or recipient_id = auth.uid() or is_teacher_of(classroom_id)));
create policy ch_ins on chat_messages for insert to authenticated with check (
  sender_id = auth.uid() and is_member_of(classroom_id)
  and (file_path is null or file_path like classroom_id::text || '/chat/' || auth.uid()::text || '/%') and (
    is_teacher_of(classroom_id)
    or ((select chat_enabled from classrooms where id = classroom_id)
        and (recipient_id is null or exists(select 1 from classrooms where id = classroom_id and teacher_id = recipient_id)))));
create policy ch_del on chat_messages for delete to authenticated using (is_teacher_of(classroom_id));

-- attendance: فقط خواندن؛ نوشتن فقط از طریق RPC
drop policy if exists as_sel on attendance_sessions; drop policy if exists ar_sel on attendance_records;
create policy as_sel on attendance_sessions for select to authenticated using (is_member_of(classroom_id));
create policy ar_sel on attendance_records for select to authenticated using (
  student_id = auth.uid() or is_teacher_of((select classroom_id from attendance_sessions a where a.id = attendance_id)));

-- question requests
drop policy if exists q_sel on question_requests; drop policy if exists q_ins on question_requests; drop policy if exists q_upd on question_requests;
create policy q_sel on question_requests for select to authenticated using (student_id = auth.uid() or is_teacher_of(classroom_id));
create policy q_ins on question_requests for insert to authenticated with check (
  student_id = auth.uid() and status = 'waiting' and is_member_of(classroom_id)
  and exists(select 1 from classroom_sessions s where s.id = session_id and s.classroom_id = classroom_id and s.ended_at is null));
create policy q_upd on question_requests for update to authenticated
  using (student_id = auth.uid() or is_teacher_of(classroom_id))
  with check (is_teacher_of(classroom_id) or (student_id = auth.uid() and status = 'cancelled'));

-- events
drop policy if exists e_sel on classroom_events;
create policy e_sel on classroom_events for select to authenticated using (is_teacher_of(classroom_id));

-- board docs / annotations
drop policy if exists bd_sel on board_documents; drop policy if exists bd_ins on board_documents; drop policy if exists bd_del on board_documents;
create policy bd_sel on board_documents for select to authenticated using (is_member_of(classroom_id));
create policy bd_ins on board_documents for insert to authenticated with check (is_teacher_of(classroom_id) and uploaded_by = auth.uid());
create policy bd_del on board_documents for delete to authenticated using (is_teacher_of(classroom_id));

drop policy if exists ba_sel on board_annotations; drop policy if exists ba_ins on board_annotations;
create policy ba_sel on board_annotations for select to authenticated using (is_member_of(classroom_id));
create policy ba_ins on board_annotations for insert to authenticated with check (
  author_id = auth.uid() and is_member_of(classroom_id)
  and exists(select 1 from classroom_sessions s where s.id = session_id and s.classroom_id = classroom_id and s.ended_at is null)
  and (is_teacher_of(classroom_id)
       or exists(select 1 from user_permissions p where p.classroom_id = board_annotations.classroom_id and p.user_id = auth.uid() and p.can_draw)));

-- live streams
drop policy if exists l_sel on live_streams; drop policy if exists l_ins on live_streams; drop policy if exists l_upd on live_streams;
create policy l_sel on live_streams for select to authenticated using (is_member_of(classroom_id));
create policy l_ins on live_streams for insert to authenticated with check (is_teacher_of(classroom_id) and started_by = auth.uid() and is_recorded = false);
create policy l_upd on live_streams for update to authenticated using (is_teacher_of(classroom_id)) with check (is_teacher_of(classroom_id) and is_recorded = false);

-- user permissions
drop policy if exists up_sel on user_permissions; drop policy if exists up_all on user_permissions;
create policy up_sel on user_permissions for select to authenticated using (user_id = auth.uid() or is_teacher_of(classroom_id));
create policy up_all on user_permissions for all to authenticated using (is_teacher_of(classroom_id)) with check (is_teacher_of(classroom_id));

-- ---------- RPC ----------
create or replace function log_event(c uuid, s uuid, k text, p jsonb default '{}') returns void
language sql security definer set search_path = public as $$
  insert into classroom_events(classroom_id, session_id, actor_id, kind, payload) values (c, s, auth.uid(), k, p) $$;
revoke all on function log_event(uuid,uuid,text,jsonb) from public, anon, authenticated;

create or replace function join_classroom(code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if auth.uid() is null then raise exception 'ابتدا وارد شوید'; end if;
  select id into cid from classrooms where join_code = upper(trim(code));
  if cid is null then raise exception 'کد کلاس نادرست است'; end if;
  insert into classroom_members(classroom_id, user_id) values (cid, auth.uid()) on conflict do nothing;
  return cid;
end $$;

create or replace function start_session(c uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if not is_teacher_of(c) then raise exception 'فقط معلم'; end if;
  select id into sid from classroom_sessions where classroom_id = c and ended_at is null;
  if sid is null then
    insert into classroom_sessions(classroom_id, started_by) values (c, auth.uid()) returning id into sid;
    perform log_event(c, sid, 'session_started');
  end if;
  return sid;
end $$;

create or replace function end_session(c uuid) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if not is_teacher_of(c) then raise exception 'فقط معلم'; end if;
  update classroom_sessions set ended_at = now() where classroom_id = c and ended_at is null returning id into sid;
  update live_streams set ended_at = now() where classroom_id = c and ended_at is null;
  update user_permissions set can_draw = false, can_speak = false where classroom_id = c;
  update attendance_sessions set deadline_at = least(deadline_at, now()) where classroom_id = c and finalized_at is null;
  update question_requests set status = 'cancelled' where classroom_id = c and status in ('waiting','selected');
  perform log_event(c, sid, 'session_ended');
end $$;

create or replace function start_attendance(sid uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid; aid uuid;
begin
  select classroom_id into cid from classroom_sessions where id = sid and ended_at is null;
  if cid is null then raise exception 'جلسه فعال نیست'; end if;
  if not is_teacher_of(cid) then raise exception 'فقط معلم'; end if;
  if exists(select 1 from attendance_sessions where session_id = sid and finalized_at is null and deadline_at > now()) then
    raise exception 'یک حضور و غیاب در جریان است';
  end if;
  insert into attendance_sessions(classroom_id, session_id, started_by) values (cid, sid, auth.uid()) returning id into aid;
  insert into attendance_records(attendance_id, student_id)
    select aid, user_id from classroom_members where classroom_id = cid;
  perform log_event(cid, sid, 'attendance_started', jsonb_build_object('attendance_id', aid));
  return aid;
end $$;

create or replace function declare_present(aid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a attendance_sessions;
begin
  select * into a from attendance_sessions where id = aid;
  if a.id is null then raise exception 'یافت نشد'; end if;
  if now() < a.camera_opens_at then raise exception 'هنوز زمان اعلام حضور نرسیده'; end if;
  if now() > a.deadline_at then raise exception 'مهلت تمام شده'; end if;
  update attendance_records set declared_at = now()
   where attendance_id = aid and student_id = auth.uid() and status = 'pending';
end $$;

create or replace function report_camera_lost(aid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a attendance_sessions;
begin
  select * into a from attendance_sessions where id = aid;
  if a.id is null or now() > a.deadline_at then return; end if;
  update attendance_records set status = 'needs_review'
   where attendance_id = aid and student_id = auth.uid() and status = 'pending';
  perform log_event(a.classroom_id, a.session_id, 'camera_lost', jsonb_build_object('student', auth.uid()));
end $$;

create or replace function confirm_attendance(rid uuid, st attendance_status) returns void
language plpgsql security definer set search_path = public as $$
declare a attendance_sessions;
begin
  select s.* into a from attendance_sessions s join attendance_records r on r.attendance_id = s.id where r.id = rid;
  if a.id is null then raise exception 'یافت نشد'; end if;
  if not is_teacher_of(a.classroom_id) then raise exception 'فقط معلم'; end if;
  if st not in ('present','late') then raise exception 'وضعیت نامعتبر'; end if;
  if now() > a.deadline_at then raise exception 'مهلت تمام شده؛ از «اصلاح با توضیح» استفاده کنید'; end if;
  update attendance_records set status = st, confirmed_at = now(), confirmed_by = auth.uid() where id = rid;
end $$;

create or replace function finalize_attendance(aid uuid, force boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare a attendance_sessions; n int;
begin
  select * into a from attendance_sessions where id = aid;
  if a.id is null then raise exception 'یافت نشد'; end if;
  if not is_teacher_of(a.classroom_id) then raise exception 'فقط معلم'; end if;
  if now() < a.deadline_at and not force then raise exception 'مهلت ۱۰ دقیقه هنوز تمام نشده'; end if;
  update attendance_records set status = 'absent' where attendance_id = aid and status = 'pending';
  get diagnostics n = row_count;
  update attendance_sessions set finalized_at = now(), deadline_at = least(deadline_at, now()) where id = aid;
  perform log_event(a.classroom_id, a.session_id, 'attendance_finalized', jsonb_build_object('attendance_id', aid, 'absent', n));
  return n;
end $$;

create or replace function correct_attendance(rid uuid, st attendance_status, note text) returns void
language plpgsql security definer set search_path = public as $$
declare a attendance_sessions;
begin
  select s.* into a from attendance_sessions s join attendance_records r on r.attendance_id = s.id where r.id = rid;
  if a.id is null then raise exception 'یافت نشد'; end if;
  if not is_teacher_of(a.classroom_id) then raise exception 'فقط معلم'; end if;
  if char_length(trim(coalesce(note,''))) < 3 then raise exception 'ثبت توضیح الزامی است'; end if;
  update attendance_records set status = st, correction_note = trim(note), corrected_by = auth.uid(), confirmed_at = now(), confirmed_by = auth.uid()
   where id = rid;
  perform log_event(a.classroom_id, a.session_id, 'attendance_corrected', jsonb_build_object('record', rid, 'status', st));
end $$;

grant execute on function join_classroom(text), start_session(uuid), end_session(uuid), start_attendance(uuid),
  declare_present(uuid), report_camera_lost(uuid), confirm_attendance(uuid,attendance_status),
  finalize_attendance(uuid,boolean), correct_attendance(uuid,attendance_status,text) to authenticated;

-- ---------- Storage (خصوصی) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('class-files','class-files', false, 52428800, array['application/pdf','image/*','audio/*','video/*',
  'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = false, file_size_limit = 52428800,
  allowed_mime_types = array['application/pdf','image/*','audio/*','video/*','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'];

drop policy if exists cf_sel on storage.objects; drop policy if exists cf_ins on storage.objects; drop policy if exists cf_del on storage.objects;
create policy cf_sel on storage.objects for select to authenticated
  using (bucket_id = 'class-files' and is_member_of(((storage.foldername(name))[1])::uuid));
create policy cf_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'class-files' and is_teacher_of(((storage.foldername(name))[1])::uuid));
drop policy if exists cf_chat_ins on storage.objects;
-- فایل/ویس چت: هر عضو فقط داخل پوشه‌ی خودش: <کلاس>/chat/<کاربر>/...
create policy cf_chat_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'class-files' and (storage.foldername(name))[2] = 'chat'
    and (storage.foldername(name))[3] = auth.uid()::text
    and is_member_of(((storage.foldername(name))[1])::uuid));
create policy cf_del on storage.objects for delete to authenticated
  using (bucket_id = 'class-files' and is_teacher_of(((storage.foldername(name))[1])::uuid));

-- ---------- Realtime ----------
do $$ declare t text; begin
  foreach t in array array['chat_messages','attendance_sessions','attendance_records','question_requests',
    'classroom_sessions','board_annotations','live_streams','user_permissions','classrooms','classroom_members'] loop
    begin execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object then null; end;
  end loop; end $$;
alter table board_annotations replica identity full;
alter table user_permissions replica identity full;

commit;
