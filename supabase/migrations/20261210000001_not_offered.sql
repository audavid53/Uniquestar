-- A child who does not offer a subject (e.g. an elective, or excused): no marks are needed,
-- the subject is left off their result sheet and the class is not kept waiting for it.
alter table public.scores add column if not exists not_offered boolean not null default false;
