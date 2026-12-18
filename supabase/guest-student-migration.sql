-- اجرای یک‌بار در Supabase SQL Editor
drop policy if exists oc_profile_update_self on public.oc_profiles;
create policy oc_profile_update_self
on public.oc_profiles
for update
to authenticated
using (id = auth.uid())
with check (id = auth.uid() and role = 'student');
