-- Results are not reviewed by an administrator: remove the review step added in result_review
-- (never used; its tables were empty).
drop function if exists public.send_results(uuid, uuid, text, int);
drop function if exists public.review_results(uuid, uuid, boolean, text);
drop function if exists public.raise_result_issue(uuid, uuid, uuid, text);
drop function if exists public.resolve_result_issue(uuid, boolean);
drop function if exists public.result_open_issues(uuid, uuid);
drop function if exists public.staff_name(uuid);
drop table if exists public.result_issues;
drop table if exists public.result_submissions;
alter table public.result_sheets drop column if exists done_at;
alter table public.result_sheets drop column if exists done_by;
