-- Who can do what:
--   super admin      everything (finance, parent messages, letters & documents, families & staff,
--                    the Admin page, every class)
--   general admin    (profiles.role = 'admin') every class page, photos, subject lists, letters &
--                    documents. NOT fees or parent messages, and not the Admin page.
--   financial admin  (roles contains 'finance') fees and parent messages only.

-- An ordinary admin no longer counts as finance staff; super admins still count as everything.
create or replace function public.has_role(r text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid()
    and (super_admin or r = any (roles) or (role = 'admin' and r <> 'finance')))
$$;

-- Class pages show parents' contacts, and letters are addressed to families.
create or replace function public.can_see_family(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('finance') or public.is_admin() or exists (
    select 1 from public.students s
    where s.family_id = fid and s.active and public.is_class_teacher(s.class_id))
$$;

-- Letters & documents: administrators (general and super). Finance keeps the library of School
-- PDFs, which it attaches to parent messages.
drop policy if exists "finance sees documents" on public.documents;
drop policy if exists "finance writes documents" on public.documents;
drop policy if exists "finance edits documents" on public.documents;
create policy "admin sees documents" on public.documents for select to authenticated using (public.is_admin());
create policy "admin writes documents" on public.documents for insert to authenticated with check (public.is_admin());
create policy "admin edits documents" on public.documents for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "finance files" on public.school_files;
create policy "school files" on public.school_files for all to authenticated
  using (public.has_role('finance') or public.is_admin()) with check (public.has_role('finance') or public.is_admin());

-- the letterhead details (address, proprietress); only finance changes them
create policy "admin reads settings" on public.school_settings for select to authenticated using (public.is_admin());

-- administrators reach the School PDFs folder of the finance bucket, never receipts or sent copies
create policy "admin school pdfs read" on storage.objects for select to authenticated
  using (bucket_id = 'finance' and name like 'files/%' and public.is_admin());
create policy "admin school pdfs add" on storage.objects for insert to authenticated
  with check (bucket_id = 'finance' and name like 'files/%' and public.is_admin());
create policy "admin school pdfs remove" on storage.objects for delete to authenticated
  using (bucket_id = 'finance' and name like 'files/%' and public.is_admin());

-- Managing classes, terms, teachers' classes and staff roles: super admins only.
drop policy if exists "admin classes" on public.classes;
create policy "super admin classes" on public.classes for all to authenticated using (public.is_super_admin()) with check (public.is_super_admin());

drop policy if exists "admin terms" on public.terms;
create policy "super admin terms" on public.terms for all to authenticated using (public.is_super_admin()) with check (public.is_super_admin());

drop policy if exists "admin rates" on public.fee_rates;

drop policy if exists "admin approves assignments" on public.teacher_assignments;
create policy "super admin approves assignments" on public.teacher_assignments for update to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "remove assignments" on public.teacher_assignments;
create policy "remove assignments" on public.teacher_assignments for delete to authenticated
  using (teacher_id = auth.uid() or public.is_super_admin());
drop policy if exists "request assignments" on public.teacher_assignments;
create policy "request assignments" on public.teacher_assignments for insert to authenticated
  with check ((teacher_id = auth.uid() and not approved and approved_by is null) or public.is_super_admin());

drop policy if exists "admin approves" on public.teacher_classes;
create policy "super admin approves" on public.teacher_classes for update to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "remove class link" on public.teacher_classes;
create policy "remove class link" on public.teacher_classes for delete to authenticated
  using (teacher_id = auth.uid() or public.is_super_admin());
drop policy if exists "request a class" on public.teacher_classes;
create policy "request a class" on public.teacher_classes for insert to authenticated
  with check ((teacher_id = auth.uid() and not approved) or public.is_super_admin());

drop policy if exists "edit own profile" on public.profiles;
create policy "edit own profile" on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_super_admin()) with check (id = auth.uid() or public.is_super_admin());

-- removing pupils or families for good
drop policy if exists "delete families" on public.families;
create policy "delete families" on public.families for delete to authenticated using (public.is_super_admin());
drop policy if exists "delete students" on public.students;
create policy "delete students" on public.students for delete to authenticated using (public.is_super_admin());

create or replace function public.protect_profile_role()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.role is distinct from old.role or new.roles is distinct from old.roles) and not public.is_super_admin() then
    raise exception 'Only a super admin can change roles.';
  end if;
  if new.super_admin is distinct from old.super_admin and auth.uid() is not null then
    raise exception 'super administrators are set by the school owner in the database';
  end if;
  return new;
end $$;

create or replace function public.admin_set_assignments(p_teacher uuid, p_items jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Only a super admin can assign teachers.'; end if;
  delete from public.teacher_assignments ta
  where ta.teacher_id = p_teacher and not exists (
    select 1 from jsonb_array_elements(p_items) i
    where (i->>'class_id')::uuid = ta.class_id
      and nullif(i->>'subject_id', '')::uuid is not distinct from ta.subject_id);
  insert into public.teacher_assignments (teacher_id, class_id, subject_id, approved, approved_by)
  select p_teacher, (i->>'class_id')::uuid, nullif(i->>'subject_id', '')::uuid, true, auth.uid()
  from jsonb_array_elements(p_items) i
  on conflict (teacher_id, class_id, subject_id)
    do update set approved = true, approved_by = excluded.approved_by;
end $$;

create or replace function public.admin_set_teacher(p_class uuid, p_subject uuid, p_teacher uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Only a super admin can assign teachers.'; end if;
  delete from public.teacher_assignments
  where class_id = p_class and subject_id is not distinct from p_subject
    and (p_teacher is null or teacher_id <> p_teacher);
  if p_teacher is not null then
    insert into public.teacher_assignments (teacher_id, class_id, subject_id, approved, approved_by)
    values (p_teacher, p_class, p_subject, true, auth.uid())
    on conflict (teacher_id, class_id, subject_id)
      do update set approved = true, approved_by = excluded.approved_by;
  end if;
end $$;

-- Families & staff: super admins only.
create or replace function public.family_set_left(p_family uuid, p_left boolean, p_on date default null, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare kids uuid[];
begin
  if not public.is_super_admin() then raise exception 'Only a super admin can do this.'; end if;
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

create or replace function public.staff_set_left(p_person uuid, p_left boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Only a super admin can do this.'; end if;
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
