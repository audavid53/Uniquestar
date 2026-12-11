-- Results-ready messages: each child's result sheet sent to the parents on WhatsApp, class by class.
--
-- result_notices  one row per child and term once the result has gone, so nothing is sent twice.
--                 with_credit: this message also introduced the parent credit score (only the
--                 family's first results message of the term carries it).
-- comm_templates 'results_ready': the message, editable in the library.

create table public.result_notices (
  id           uuid primary key default gen_random_uuid(),
  student_id   uuid not null references public.students(id) on delete cascade,
  term_id      uuid not null references public.terms(id) on delete cascade,
  family_id    uuid references public.families(id) on delete set null,
  sent_to      text[] not null default '{}',
  with_credit  boolean not null default false,
  sent_by      uuid references public.profiles(id) default auth.uid(),
  sent_at      timestamptz not null default now(),
  unique (student_id, term_id)
);
create index result_notices_family_idx on public.result_notices (family_id, term_id);

alter table public.result_notices enable row level security;
create policy "finance sees result notices" on public.result_notices for select to authenticated
  using (public.has_role('finance'));
create policy "finance records result notices" on public.result_notices for insert to authenticated
  with check (public.has_role('finance'));
create policy "finance updates result notices" on public.result_notices for update to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));
create policy "super admin removes result notices" on public.result_notices for delete to authenticated
  using (public.is_super_admin());

insert into public.comm_templates (key, name, category, description, sort_order, body) values
('results_ready', 'Results ready', 'end_of_term',
 'Each child''s result sheet, sent class by class once the result is ready (Parent messages → Results). The family''s first results message also introduces the parent credit score and thanks those who paid before resumption.', 40,
$b$Good day, {{parent_name}}.

We are pleased to share {{child_name}}'s {{result_term}} {{session}} result ({{class_name}}). The result sheet is attached.

{{credit_thanks}}

{{credit_intro}}

{{credit_nudge}}

Thank you for your continued support.
*Unique Star International School*$b$)
on conflict (key) do nothing;
