-- Teaching assignments, one row per class + subject.
--   subject_id IS NULL -> class teacher of that class (children, parents, photos, all scores, results)
--   subject_id = X     -> teaches subject X in that class (class list + scores for X)
-- A teacher sends every class and subject they teach in one request; the admin approves the
-- whole request at once (or removes single lines), and can assign or move registered teachers
-- directly. Replaces teacher_classes (one row per class with a subject_ids array), which is
-- kept, unused, so phones still running the previous version don't break; drop it later.

create table public.teacher_assignments (
  id            uuid primary key default gen_random_uuid(),
  teacher_id    uuid not null references public.profiles(id) on delete cascade,
  class_id      uuid not null references public.classes(id) on delete cascade,
  subject_id    uuid references public.subjects(id) on delete cascade,
  approved      boolean not null default false,
  approved_by   uuid references public.profiles(id),
  requested_at  timestamptz not null default now(),
  constraint teacher_assignments_once unique nulls not distinct (teacher_id, class_id, subject_id)
);
create index teacher_assignments_class on public.teacher_assignments (class_id, subject_id);

-- a subject line must name a subject of that class
create or replace function public.check_assignment_subject()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.subject_id is not null and not exists (
    select 1 from public.subjects s where s.id = new.subject_id and s.class_id = new.class_id) then
    raise exception 'That subject is not taught in that class.';
  end if;
  return new;
end $$;
create trigger teacher_assignments_subject before insert or update on public.teacher_assignments
  for each row execute function public.check_assignment_subject();

-- copy what exists today
insert into public.teacher_assignments (teacher_id, class_id, subject_id, approved, approved_by, requested_at)
select tc.teacher_id, tc.class_id, null, tc.approved, tc.approved_by, tc.requested_at
from public.teacher_classes tc where tc.subject_ids is null
on conflict do nothing;
insert into public.teacher_assignments (teacher_id, class_id, subject_id, approved, approved_by, requested_at)
select tc.teacher_id, tc.class_id, s.id, tc.approved, tc.approved_by, tc.requested_at
from public.teacher_classes tc
join public.subjects s on s.id = any (tc.subject_ids) and s.class_id = tc.class_id
where tc.subject_ids is not null
on conflict do nothing;

-- ---------------------------------------------------------------- access checks
create or replace function public.teaches_class(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.teacher_assignments
    where teacher_id = auth.uid() and class_id = cid and approved)
$$;

create or replace function public.is_class_teacher(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.teacher_assignments
    where teacher_id = auth.uid() and class_id = cid and approved and subject_id is null)
$$;

create or replace function public.can_score(sid uuid, subid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1
    from public.students s
    join public.subjects sub on sub.id = subid and sub.class_id = s.class_id
    join public.teacher_assignments ta on ta.class_id = s.class_id
    where s.id = sid and ta.teacher_id = auth.uid() and ta.approved
      and (ta.subject_id is null or ta.subject_id = subid))
$$;

drop policy "add families" on public.families;
create policy "add families" on public.families for insert to authenticated with check (
  public.is_admin() or exists (select 1 from public.teacher_assignments ta
    where ta.teacher_id = auth.uid() and ta.approved and ta.subject_id is null));

-- class picked at sign-up becomes a class-teacher request
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, phone, role)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'full_name', ''),
          new.raw_user_meta_data->>'phone',
          case when exists (select 1 from public.admin_emails a where lower(a.email) = lower(new.email))
               then 'admin' else 'teacher' end);
  if new.raw_user_meta_data ? 'class_id' then
    insert into public.teacher_assignments (teacher_id, class_id)
    select new.id, c.id from public.classes c
    where c.id::text = new.raw_user_meta_data->>'class_id'
    on conflict do nothing;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- row-level security
alter table public.teacher_assignments enable row level security;

create policy "see own assignments" on public.teacher_assignments for select to authenticated
  using (teacher_id = auth.uid() or public.is_admin());
-- teachers ask (never pre-approved); admins assign
create policy "request assignments" on public.teacher_assignments for insert to authenticated
  with check ((teacher_id = auth.uid() and not approved and approved_by is null) or public.is_admin());
create policy "admin approves assignments" on public.teacher_assignments for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
-- teachers can withdraw a request or stop teaching something; admins remove anything
create policy "remove assignments" on public.teacher_assignments for delete to authenticated
  using (teacher_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------- admin tools
-- Who teaches what is changed in one step, so a half-done move never leaves a gap.

-- Give one class or subject to a teacher (replacing whoever had it), or clear it (p_teacher null).
create or replace function public.admin_set_teacher(p_class uuid, p_subject uuid, p_teacher uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an administrator can assign teachers.'; end if;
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

-- Set everything one teacher teaches: p_items = [{"class_id": "...", "subject_id": null | "..."}, ...].
-- Lines not listed are removed; listed lines are approved.
create or replace function public.admin_set_assignments(p_teacher uuid, p_items jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an administrator can assign teachers.'; end if;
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

revoke all on function public.admin_set_teacher(uuid, uuid, uuid) from public, anon;
revoke all on function public.admin_set_assignments(uuid, jsonb) from public, anon;
grant execute on function public.admin_set_teacher(uuid, uuid, uuid) to authenticated;
grant execute on function public.admin_set_assignments(uuid, jsonb) to authenticated;
