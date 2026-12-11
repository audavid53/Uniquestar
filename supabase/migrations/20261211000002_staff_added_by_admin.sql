-- Teachers added by a super admin (Admin → Teachers → Add a teacher, through the `staff` function).
-- can_sign_in: false for an account made without an email: it puts the teacher's name on classes
-- and result sheets, and gets a login later (Admin → Teachers → the teacher → Give a login).
alter table public.profiles add column if not exists can_sign_in boolean not null default true;
