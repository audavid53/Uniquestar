-- The name printed as TEACHER on a class's result sheets: the approved class teacher
-- (form teacher in JSS/SS), as written in their own profile. Teachers can only read their
-- own profile, so this returns just the name, and only to staff who work with the class.
create or replace function public.class_teacher_name(p_class uuid)
returns text language sql stable security definer set search_path = public as $$
  select string_agg(nullif(trim(p.full_name), ''), ' / ' order by ta.requested_at)
  from public.teacher_assignments ta
  join public.profiles p on p.id = ta.teacher_id
  where ta.class_id = p_class and ta.subject_id is null and ta.approved
    and (public.teaches_class(p_class) or public.has_role('finance'))
$$;
revoke all on function public.class_teacher_name(uuid) from public, anon;
grant execute on function public.class_teacher_name(uuid) to authenticated;
