-- Results by family, and the credit score measured against the fee policy.
--
-- * Fee policy: at least 60% of the fees before resumption, the balance by the end of the first month.
--   A term paid in full is now scored: before resumption; on policy (60% before resumption, the rest
--   within the first month); within the first month but under 60% at resumption; after the first
--   month, before the exams; after the exams; after the term ended. "Before the first test" goes.
-- * The "Results ready" message goes once per family, with every ready child's result sheet, names
--   the children whose results will follow, and (first message of the term) gives the resumption
--   date, the fee policy and the parent credit score, worded so that no late payment reads as allowed.

alter table public.family_term_records drop constraint if exists family_term_records_stage_check;
update public.family_term_records set stage = 'on_policy' where stage = 'before_test';
alter table public.family_term_records add constraint family_term_records_stage_check check (stage in
  ('before_resumption','on_policy','by_first_month','before_exam','after_exam','late','not_cleared'));

update public.comm_templates set
  description = 'One message per family with the result sheet of every child whose result is ready, sent from Parent messages → Results. Children whose results are not ready yet are named, with word that theirs will follow. The family''s first results message of the term also gives the resumption date, the fee policy and the parent credit score, and thanks those who paid before resumption.',
  body = $b$Good day, {{parent_name}}.

We are pleased to share the {{result_term}} {{session}} {{result_word}} of {{children_results}}. Please find the {{sheet_word}} attached.

{{pending_note}}

Thank you for partnering with us throughout the term!

{{credit_thanks}}

{{looking_ahead}}

{{credit_intro}}

{{credit_nudge}}

We truly appreciate your continued trust and support, and we wish your family a restful holiday.

Warm regards,
*Unique Star International School*$b$
where key = 'results_ready';
