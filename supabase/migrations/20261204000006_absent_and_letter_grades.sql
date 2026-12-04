-- Marks a child missed, and the pre-nursery way of marking.
--
-- absent: the boxes the child missed (did not write the CA or the exam). They count as 0 in the
--   total and print as "-" on the result sheet. ca1 / ca2 / exam for the number sheets,
--   ca / exam for pre-nursery.
-- ca_grade, exam_grade, note: pre-nursery (and crèche) sheets have no numbers. The teacher gives
--   a letter for CA and for the exam, and writes a short comment for each subject.
alter table public.scores
  add column if not exists absent text[] not null default '{}',
  add column if not exists ca_grade text,
  add column if not exists exam_grade text,
  add column if not exists note text;

alter table public.scores drop constraint if exists scores_absent_check;
alter table public.scores add constraint scores_absent_check check (absent <@ array['ca1', 'ca2', 'exam', 'ca']::text[]);
alter table public.scores drop constraint if exists scores_ca_grade_check;
alter table public.scores add constraint scores_ca_grade_check check (ca_grade in ('A', 'B', 'C', 'D', 'E', 'F'));
alter table public.scores drop constraint if exists scores_exam_grade_check;
alter table public.scores add constraint scores_exam_grade_check check (exam_grade in ('A', 'B', 'C', 'D', 'E', 'F'));
alter table public.scores drop constraint if exists scores_note_length;
alter table public.scores add constraint scores_note_length check (char_length(note) <= 400);
