-- Credit score: reward paying early, counting from 1st Term 2026/2027 (ended 3 December 2026).
--
-- * Each term's milestones: resumption (starts_on), first test (test_on), exams (exam_on), last day
--   (ends_on). A term is scored by when its fees were paid in full: before resumption scores highest
--   and earns bonus points, then before the first test, before the exams, after the exams.
-- * school_settings.credit_start_term_id: the first term the score counts. Nothing before it counts,
--   so the "record before the app" (family_credit) goes.
-- * family_term_records: how a family paid a term whose payments are not in the app (1st Term
--   2026/2027), entered by the bursar. Without one, the app reads that term from what was still
--   owed from it on the next term's bill.
-- * Fee message templates get {{credit_note}}: a gentle word about the credit score.

alter table public.terms
  add column test_on date,   -- first test of the term
  add column exam_on date;   -- exams begin

alter table public.school_settings
  add column credit_start_term_id uuid references public.terms(id);

drop table public.family_credit;

create table public.family_term_records (
  family_id   uuid not null references public.families(id) on delete cascade,
  term_id     uuid not null references public.terms(id) on delete cascade,
  stage       text not null check (stage in
                ('before_resumption','before_test','before_exam','after_exam','late','not_cleared')),
  note        text,
  updated_by  uuid references public.profiles(id) default auth.uid(),
  updated_at  timestamptz not null default now(),
  primary key (family_id, term_id)
);
create trigger family_term_records_touch before update on public.family_term_records
  for each row execute function public.touch_updated_at();
alter table public.family_term_records enable row level security;
create policy "finance term records" on public.family_term_records for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));

-- the term that ended on 3 December 2026 is where the score starts
update public.terms set ends_on = '2026-12-03'
 where session = '2026/2027' and name = '1st Term' and ends_on is null;
update public.school_settings set credit_start_term_id =
  (select id from public.terms where session = '2026/2027' and name = '1st Term')
 where credit_start_term_id is null;
-- the term being collected resumes on the date in Finance settings
update public.terms t set starts_on = s.resumption_date
  from public.school_settings s
 where t.id = s.fees_term_id and t.starts_on is null and s.resumption_date is not null;

-- ---------------------------------------------------------------- templates: {{credit_note}}
update public.comm_templates
   set body = replace(body, E'{{commitment_sentence}}\n', E'{{commitment_sentence}}\n\n{{credit_note}}\n')
 where key = 'payment_confirmation' and body not like '%credit_note%' and body like E'%{{commitment_sentence}}\n%';

update public.comm_templates
   set body = replace(body, E'Balance — *{{balance}}*\n', E'Balance — *{{balance}}*\n\n{{credit_note}}\n')
 where key = 'fees_reminder' and body not like '%credit_note%' and body like E'%Balance — *{{balance}}*\n%';

update public.comm_templates
   set body = replace(body, 'At least 60% of total fees should be paid before classes resume.',
                      E'At least 60% of total fees should be paid before classes resume.\n\n{{credit_note}}')
 where key = 'fees_packet' and body not like '%credit_note%';

update public.comm_templates
   set body = replace(body, 'At least 60% of total fees should be paid before classes resume on {{resumption_date}}.',
                      E'At least 60% of total fees should be paid before classes resume on {{resumption_date}}.\n\n{{credit_note}}')
 where key = 'fees_breakdown' and body not like '%credit_note%';
