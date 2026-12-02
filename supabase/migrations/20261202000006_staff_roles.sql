-- Staff duties on top of teaching:
--   finance         Financial administrator: school fees for every family
--   digital         Digital administrator: children's photos in every class
--   head_nursery    Head of Nursery (Crèche, Pre-Nursery, Nursery 1-2, Transition): subject lists
--   head_primary    Head of Primary (Primary 1-6): subject lists
--   head_secondary  Head of Secondary (JSS, SS): subject lists
-- Admins can do everything. Class teachers no longer see fees or change subjects.
alter table public.profiles add column roles text[] not null default '{}';
alter table public.profiles add constraint profiles_roles_valid
  check (roles <@ array['finance','digital','head_nursery','head_primary','head_secondary']::text[]);

create or replace function public.has_role(r text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and (role = 'admin' or r = any (roles)))
$$;

create or replace function public.section_group(sec text)
returns text language sql immutable as $$
  select case when sec in ('creche','pre_nursery','nursery') then 'nursery'
              when sec = 'primary' then 'primary' else 'secondary' end
$$;

create or replace function public.can_edit_subjects(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.classes c where c.id = cid
                 and public.has_role('head_' || public.section_group(c.section)))
$$;

-- only admins may change anyone's role or duties
create or replace function public.protect_profile_role()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.role is distinct from old.role or new.roles is distinct from old.roles) and not public.is_admin() then
    raise exception 'only an admin can change roles';
  end if;
  return new;
end $$;

-- parents' details: admins, finance, and class teachers of the family's children
create or replace function public.can_see_family(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('finance') or exists (
    select 1 from public.students s
    where s.family_id = fid and s.active and public.is_class_teacher(s.class_id))
$$;

-- finance and digital admins see every child; digital admins update photos
create policy "staff see students" on public.students for select to authenticated
  using (public.has_role('finance') or public.has_role('digital'));
create policy "digital edits photos" on public.students for update to authenticated
  using (public.has_role('digital')) with check (public.has_role('digital'));

-- fees: financial administrators (and admins) only
drop policy "see bills" on public.fee_bills;
drop policy "admin bills" on public.fee_bills;
create policy "finance bills" on public.fee_bills for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));
drop policy "see payments" on public.payments;
drop policy "admin payments" on public.payments;
create policy "finance payments" on public.payments for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));

-- subject lists: heads of section (and admins)
drop policy "teacher subjects" on public.subjects;
create policy "heads edit subjects" on public.subjects for all to authenticated
  using (public.can_edit_subjects(class_id)) with check (public.can_edit_subjects(class_id));

-- photos bucket: digital administrators everywhere
create policy "digital photos" on storage.objects for all to authenticated
  using (bucket_id = 'photos' and public.has_role('digital'))
  with check (bucket_id = 'photos' and public.has_role('digital'));
