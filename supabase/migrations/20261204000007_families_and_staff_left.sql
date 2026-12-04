-- Families and staff who leave the school: they stay on record (names, numbers, children) but
-- drop out of class lists and messages. Nothing is deleted.

alter table public.families
  add column if not exists status text not null default 'current' check (status in ('current', 'left')),
  add column if not exists left_on date,
  add column if not exists left_reason text check (char_length(left_reason) <= 300),
  -- the children who were at school when the family left, so "back at school" brings back the same ones
  add column if not exists left_children uuid[] not null default '{}';

alter table public.profiles
  add column if not exists left_on date;

/** Finance staff mark a family as left (its children leave the class lists) or back at school. */
create or replace function public.family_set_left(p_family uuid, p_left boolean, p_on date default null, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare kids uuid[];
begin
  if not public.has_role('finance') then raise exception 'Only financial administrators can do this.'; end if;
  if p_left then
    select coalesce(array_agg(id), '{}') into kids from public.students where family_id = p_family and active;
    update public.families set status = 'left', left_on = coalesce(p_on, current_date),
      left_reason = nullif(trim(p_reason), ''), left_children = kids, updated_at = now() where id = p_family;
    update public.students set active = false, updated_at = now() where id = any (kids);
  else
    select left_children into kids from public.families where id = p_family;
    update public.students set active = true, updated_at = now() where id = any (coalesce(kids, '{}'));
    update public.families set status = 'current', left_on = null, left_reason = null, left_children = '{}', updated_at = now() where id = p_family;
  end if;
end $$;

/**
 * An administrator marks a staff member as left: they keep their name and number here, but lose
 * their classes, subjects and duties (so they no longer see any pupil). Super admins cannot be marked.
 */
create or replace function public.staff_set_left(p_person uuid, p_left boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an administrator can do this.'; end if;
  if p_person = auth.uid() then raise exception 'You cannot mark yourself as left.'; end if;
  if exists (select 1 from public.profiles where id = p_person and super_admin) then
    raise exception 'A super admin cannot be marked as left.';
  end if;
  if p_left then
    delete from public.teacher_assignments where teacher_id = p_person;
    update public.profiles set left_on = current_date, roles = '{}', role = 'teacher' where id = p_person;
  else
    update public.profiles set left_on = null where id = p_person;
  end if;
end $$;

revoke all on function public.family_set_left(uuid, boolean, date, text) from public, anon;
revoke all on function public.staff_set_left(uuid, boolean) from public, anon;
grant execute on function public.family_set_left(uuid, boolean, date, text) to authenticated;
grant execute on function public.staff_set_left(uuid, boolean) to authenticated;
