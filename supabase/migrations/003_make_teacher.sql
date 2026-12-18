-- 003_make_teacher.sql — ارتقای یک حساب به معلم/مدیر (دستی، فقط در SQL Editor)
-- 1) خانم نریمانی ابتدا با ایمیل خودش از صفحه‌ی کلاس «ثبت‌نام» کند.
-- 2) ایمیل را جایگزین و اجرا کنید:
update profiles set role = 'teacher'
 where id = (select id from auth.users where email = 'TEACHER_EMAIL_HERE');
insert into teachers(id) select id from profiles where role = 'teacher' on conflict do nothing;
-- برای مدیر سامانه: role = 'admin'
