-- A teacher can teach several classes, and in each either the whole class
-- (class teacher) or only some subjects (subject teacher).
--   teacher_classes.subject_ids IS NULL  -> class teacher: children, parents,
--                                           photos, all scores, comments, results
--   teacher_classes.subject_ids = {...}  -> subject teacher: sees the class list,
--                                           enters scores for those subjects only
alter table public.teacher_classes add column subject_ids uuid[];

create or replace function public.is_class_teacher(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.teacher_classes
    where teacher_id = auth.uid() and class_id = cid and approved and subject_ids is null)
$$;

create or replace function public.can_view_student(sid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.students s where s.id = sid and public.teaches_class(s.class_id))
$$;

-- class-teacher level access to one child (details, photo, comments)
create or replace function public.can_edit_student(sid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.students s where s.id = sid and public.is_class_teacher(s.class_id))
$$;

create or replace function public.can_score(sid uuid, subid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1
    from public.students s
    join public.subjects sub on sub.id = subid and sub.class_id = s.class_id
    join public.teacher_classes tc on tc.class_id = s.class_id
    where s.id = sid and tc.teacher_id = auth.uid() and tc.approved
      and (tc.subject_ids is null or subid = any (tc.subject_ids)))
$$;

-- parents and fees: class teachers and admins only
create or replace function public.can_see_family(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.students s
    where s.family_id = fid and s.active and public.is_class_teacher(s.class_id))
$$;

-- students: every teacher of the class can see the list; class teachers edit
drop policy "add students" on public.students;
drop policy "edit students" on public.students;
create policy "add students" on public.students for insert to authenticated with check (public.is_class_teacher(class_id));
create policy "edit students" on public.students for update to authenticated
  using (public.is_class_teacher(class_id)) with check (public.is_class_teacher(class_id));

drop policy "add families" on public.families;
create policy "add families" on public.families for insert to authenticated with check (
  public.is_admin() or exists (select 1 from public.teacher_classes tc
    where tc.teacher_id = auth.uid() and tc.approved and tc.subject_ids is null));

drop policy "teacher subjects" on public.subjects;
create policy "teacher subjects" on public.subjects for all to authenticated
  using (public.is_class_teacher(class_id)) with check (public.is_class_teacher(class_id));

drop policy "scores rw" on public.scores;
create policy "read scores" on public.scores for select to authenticated using (public.can_view_student(student_id));
create policy "add scores" on public.scores for insert to authenticated with check (public.can_score(student_id, subject_id));
create policy "edit scores" on public.scores for update to authenticated
  using (public.can_score(student_id, subject_id)) with check (public.can_score(student_id, subject_id));
create policy "delete scores" on public.scores for delete to authenticated using (public.can_score(student_id, subject_id));

drop policy "sheets rw" on public.result_sheets;
create policy "read sheets" on public.result_sheets for select to authenticated using (public.can_view_student(student_id));
create policy "write sheets" on public.result_sheets for all to authenticated
  using (public.can_edit_student(student_id)) with check (public.can_edit_student(student_id));

drop policy "read photos" on storage.objects;
create policy "read photos" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.can_view_student(((storage.foldername(name))[2])::uuid));

-- teachers can change the subjects on a request until it is approved
create policy "edit own request" on public.teacher_classes for update to authenticated
  using (teacher_id = auth.uid() and not approved) with check (teacher_id = auth.uid() and not approved);
