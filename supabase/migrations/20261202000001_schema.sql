-- Unique Star school management: core schema
-- Fees tracker, class management (parents + children), result preparation.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- reference
create table public.terms (
  id            uuid primary key default gen_random_uuid(),
  session       text not null,               -- e.g. 2026/2027
  name          text not null check (name in ('1st Term','2nd Term','3rd Term')),
  school_days   int,
  is_current    boolean not null default false,
  starts_on     date,
  ends_on       date,
  unique (session, name)
);
create unique index terms_one_current on public.terms (is_current) where is_current;

create table public.classes (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique,        -- matches the fees ledger dropdown
  sort_order    int  not null,
  section       text not null check (section in ('creche','pre_nursery','nursery','primary','jss','ss')),
  template_key  text not null check (template_key in ('pre_nursery','nursery','jss','ss')),
  fee_band      text not null,
  next_class    text,
  print_label   text not null                -- what appears in CLASS: on the sheet
);

create table public.subjects (
  id            uuid primary key default gen_random_uuid(),
  class_id      uuid not null references public.classes(id) on delete cascade,
  name          text not null,
  sort_order    int  not null default 0,
  unique (class_id, name)
);

create table public.fee_rates (
  id            uuid primary key default gen_random_uuid(),
  term_id       uuid not null references public.terms(id) on delete cascade,
  fee_band      text not null,
  total_fees    numeric(12,2),
  tuition       numeric(12,2),
  unique (term_id, fee_band)
);

-- ---------------------------------------------------------------- people
create table public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  full_name     text not null default '',
  phone         text,
  role          text not null default 'teacher' check (role in ('teacher','admin')),
  created_at    timestamptz not null default now()
);

create table public.teacher_classes (
  teacher_id    uuid not null references public.profiles(id) on delete cascade,
  class_id      uuid not null references public.classes(id) on delete cascade,
  approved      boolean not null default false,
  approved_by   uuid references public.profiles(id),
  requested_at  timestamptz not null default now(),
  primary key (teacher_id, class_id)
);

create table public.families (
  id              uuid primary key default gen_random_uuid(),
  ledger_sno      int unique,                -- S/NO in the Fees Ledger sheet
  surname         text not null,             -- "Parent" column of the ledger
  father_name     text,
  mother_name     text,
  father_phone    text,                      -- Mr. WhatsApp
  mother_phone    text,                      -- Mrs. WhatsApp
  email           text,
  address         text,
  notes           text,
  reviewed        boolean not null default false,
  reviewed_by     uuid references public.profiles(id),
  reviewed_at     timestamptz,
  updated_at      timestamptz not null default now()
);

create table public.students (
  id                uuid primary key default gen_random_uuid(),
  family_id         uuid references public.families(id) on delete set null,
  child_order       int check (child_order between 1 and 5),  -- 1st..5th child column in the ledger
  class_id          uuid not null references public.classes(id),
  surname           text not null default '',
  first_name        text not null default '',
  other_names       text not null default '',
  sex               text check (sex in ('Male','Female')),
  date_of_birth     date,
  reg_no            text,
  photo_path        text,                    -- passport crop in storage bucket "photos"
  photo_original_path text,
  drive_file_id     text,                    -- source photo in Google Drive
  drive_file_name   text,
  source_note       text,                    -- how this record was auto-filled
  active            boolean not null default true,
  reviewed          boolean not null default false,
  reviewed_by       uuid references public.profiles(id),
  reviewed_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index students_class_idx on public.students (class_id) where active;
create index students_family_idx on public.students (family_id);

-- ---------------------------------------------------------------- fees
create table public.fee_bills (
  id                uuid primary key default gen_random_uuid(),
  family_id         uuid not null references public.families(id) on delete cascade,
  term_id           uuid not null references public.terms(id) on delete cascade,
  fees_after_discount numeric(12,2) not null default 0,
  discount          numeric(12,2) not null default 0,
  brought_forward   numeric(12,2) not null default 0,   -- "Outstanding" from previous term
  note              text,
  unique (family_id, term_id)
);

create table public.payments (
  id            uuid primary key default gen_random_uuid(),
  family_id     uuid not null references public.families(id) on delete cascade,
  term_id       uuid not null references public.terms(id) on delete cascade,
  amount        numeric(12,2) not null check (amount > 0),
  paid_on       date not null default current_date,
  method        text,
  reference     text,
  recorded_by   uuid references public.profiles(id),
  created_at    timestamptz not null default now()
);
create index payments_family_term_idx on public.payments (family_id, term_id);

-- ---------------------------------------------------------------- results
create or replace function public.score_grade(score numeric)
returns text language sql immutable as $$
  select case
    when score is null then null
    when score >= 80 then 'A'
    when score >= 70 then 'B2'
    when score >= 60 then 'B3'
    when score >= 50 then 'C'
    when score >= 45 then 'D'
    when score >= 40 then 'E'
    else 'F' end
$$;

create or replace function public.grade_remark(grade text)
returns text language sql immutable as $$
  select case grade
    when 'A' then 'EXCELLENT' when 'B2' then 'VERY GOOD' when 'B3' then 'GOOD'
    when 'C' then 'AVERAGE' when 'D' then 'PASS' when 'E' then 'LOW PASS'
    when 'F' then 'FAIL' end
$$;

create table public.scores (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null references public.students(id) on delete cascade,
  term_id       uuid not null references public.terms(id) on delete cascade,
  subject_id    uuid not null references public.subjects(id) on delete cascade,
  ca1           numeric(5,2) check (ca1 between 0 and 20),
  ca2           numeric(5,2) check (ca2 between 0 and 20),
  exam          numeric(5,2) check (exam between 0 and 60),
  total         numeric(6,2) generated always as (
                  case when ca1 is null and ca2 is null and exam is null then null
                  else coalesce(ca1,0) + coalesce(ca2,0) + coalesce(exam,0) end) stored,
  grade         text generated always as (public.score_grade(
                  case when ca1 is null and ca2 is null and exam is null then null
                  else coalesce(ca1,0) + coalesce(ca2,0) + coalesce(exam,0) end)) stored,
  updated_by    uuid references public.profiles(id),
  updated_at    timestamptz not null default now(),
  unique (student_id, term_id, subject_id)
);

create table public.result_sheets (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null references public.students(id) on delete cascade,
  term_id       uuid not null references public.terms(id) on delete cascade,
  days_absent   int check (days_absent >= 0),
  traits        jsonb not null default '{}'::jsonb,   -- personality profile ratings
  comment       text,
  teacher_name  text,
  updated_by    uuid references public.profiles(id),
  updated_at    timestamptz not null default now(),
  unique (student_id, term_id)
);

-- ---------------------------------------------------------------- views
-- Per-family fee position for every term that has a bill.
create view public.fee_status with (security_invoker = on) as
select b.family_id, b.term_id, f.surname, f.ledger_sno,
       b.fees_after_discount, b.discount, b.brought_forward,
       b.fees_after_discount + b.brought_forward as total_due,
       coalesce(p.paid, 0) as paid,
       b.fees_after_discount + b.brought_forward - coalesce(p.paid, 0) as balance,
       case when coalesce(p.paid,0) = 0 then 'Unpaid'
            when coalesce(p.paid,0) >= b.fees_after_discount + b.brought_forward then 'Paid'
            else 'Part-paid' end as status,
       case when b.fees_after_discount + b.brought_forward > 0
            then round(100 * coalesce(p.paid,0) / (b.fees_after_discount + b.brought_forward), 2)
            else 100 end as pct_paid
from public.fee_bills b
join public.families f on f.id = b.family_id
left join (select family_id, term_id, sum(amount) paid from public.payments group by 1,2) p
  on p.family_id = b.family_id and p.term_id = b.term_id;

-- Subject position within class, per term.
create view public.score_positions with (security_invoker = on) as
select s.*, st.class_id,
       rank() over (partition by s.term_id, s.subject_id, st.class_id order by s.total desc nulls last) as subject_position
from public.scores s join public.students st on st.id = s.student_id
where s.total is not null;

-- Per-student totals + class average (mean of student averages).
create view public.student_term_summary with (security_invoker = on) as
with per_student as (
  select s.student_id, s.term_id, st.class_id,
         sum(s.total) as total_score, count(*) as subjects_taken,
         round(avg(s.total), 2) as average_score
  from public.scores s join public.students st on st.id = s.student_id
  where s.total is not null
  group by 1,2,3
)
select ps.*, public.score_grade(ps.average_score) as overall_grade,
       round(avg(ps.average_score) over (partition by ps.term_id, ps.class_id), 2) as class_average,
       rank() over (partition by ps.term_id, ps.class_id order by ps.average_score desc) as class_position,
       count(*) over (partition by ps.term_id, ps.class_id) as students_ranked
from per_student ps;

-- ---------------------------------------------------------------- helpers
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;

create or replace function public.teaches_class(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.teacher_classes
    where teacher_id = auth.uid() and class_id = cid and approved)
$$;

create or replace function public.can_edit_student(sid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.students s where s.id = sid and public.teaches_class(s.class_id))
$$;

create or replace function public.can_see_family(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.students s
    where s.family_id = fid and s.active and public.teaches_class(s.class_id))
$$;

-- New auth user -> profile (teacher by default; admins are promoted by an admin).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'full_name', ''),
          new.raw_user_meta_data->>'phone');
  if new.raw_user_meta_data ? 'class_id' then
    insert into public.teacher_classes (teacher_id, class_id)
    select new.id, c.id from public.classes c
    where c.id::text = new.raw_user_meta_data->>'class_id'
    on conflict do nothing;
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Teachers may edit their own name/phone but never their role.
create or replace function public.protect_profile_role()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role and not public.is_admin() then
    raise exception 'only an admin can change roles';
  end if;
  return new;
end $$;
create trigger profiles_protect_role before update on public.profiles
  for each row execute function public.protect_profile_role();

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger students_touch before update on public.students for each row execute function public.touch_updated_at();
create trigger families_touch before update on public.families for each row execute function public.touch_updated_at();
create trigger scores_touch before update on public.scores for each row execute function public.touch_updated_at();
create trigger sheets_touch before update on public.result_sheets for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- RLS
alter table public.terms enable row level security;
alter table public.classes enable row level security;
alter table public.subjects enable row level security;
alter table public.fee_rates enable row level security;
alter table public.profiles enable row level security;
alter table public.teacher_classes enable row level security;
alter table public.families enable row level security;
alter table public.students enable row level security;
alter table public.fee_bills enable row level security;
alter table public.payments enable row level security;
alter table public.scores enable row level security;
alter table public.result_sheets enable row level security;

-- reference data: any signed-in user (and anon for the sign-up class picker) can read
create policy "read terms"    on public.terms    for select using (true);
create policy "read classes"  on public.classes  for select using (true);
create policy "read subjects" on public.subjects for select to authenticated using (true);
create policy "read rates"    on public.fee_rates for select to authenticated using (true);
create policy "admin terms"    on public.terms    for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin classes"  on public.classes  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin rates"    on public.fee_rates for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "teacher subjects" on public.subjects for all to authenticated
  using (public.teaches_class(class_id)) with check (public.teaches_class(class_id));

create policy "own profile" on public.profiles for select to authenticated using (id = auth.uid() or public.is_admin());
create policy "edit own profile" on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());

create policy "see own class links" on public.teacher_classes for select to authenticated
  using (teacher_id = auth.uid() or public.is_admin());
create policy "request a class" on public.teacher_classes for insert to authenticated
  with check ((teacher_id = auth.uid() and not approved) or public.is_admin());
create policy "admin approves" on public.teacher_classes for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "remove class link" on public.teacher_classes for delete to authenticated
  using (teacher_id = auth.uid() or public.is_admin());

create policy "see families" on public.families for select to authenticated using (public.can_see_family(id));
create policy "edit families" on public.families for update to authenticated
  using (public.can_see_family(id)) with check (public.can_see_family(id));
create policy "add families" on public.families for insert to authenticated with check (
  public.is_admin() or exists (select 1 from public.teacher_classes tc where tc.teacher_id = auth.uid() and tc.approved));
create policy "delete families" on public.families for delete to authenticated using (public.is_admin());

create policy "see students" on public.students for select to authenticated using (public.teaches_class(class_id));
create policy "add students" on public.students for insert to authenticated with check (public.teaches_class(class_id));
create policy "edit students" on public.students for update to authenticated
  using (public.teaches_class(class_id)) with check (public.teaches_class(class_id));
create policy "delete students" on public.students for delete to authenticated using (public.is_admin());

create policy "see bills" on public.fee_bills for select to authenticated using (public.can_see_family(family_id));
create policy "admin bills" on public.fee_bills for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "see payments" on public.payments for select to authenticated using (public.can_see_family(family_id));
create policy "admin payments" on public.payments for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "scores rw" on public.scores for all to authenticated
  using (public.can_edit_student(student_id)) with check (public.can_edit_student(student_id));
create policy "sheets rw" on public.result_sheets for all to authenticated
  using (public.can_edit_student(student_id)) with check (public.can_edit_student(student_id));

-- ---------------------------------------------------------------- storage
insert into storage.buckets (id, name, public) values ('photos', 'photos', false)
on conflict (id) do nothing;

-- object names: students/<student_id>/passport.jpg and students/<student_id>/original.jpg
create policy "read photos" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.can_edit_student(((storage.foldername(name))[2])::uuid));
create policy "write photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.can_edit_student(((storage.foldername(name))[2])::uuid));
create policy "update photos" on storage.objects for update to authenticated
  using (bucket_id = 'photos' and public.can_edit_student(((storage.foldername(name))[2])::uuid));
create policy "delete photos" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and public.can_edit_student(((storage.foldername(name))[2])::uuid));
