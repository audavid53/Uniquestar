-- Results review: the class / form teacher marks each child's result done, sends the class's results
-- to the school for review, and resends after the review. The reviewer (an administrator) approves or
-- sends the results back, raising issues on single children or on the whole class.
--
-- result_sheets.done_at / done_by   the teacher marked this child's result done (null: not done)
-- result_submissions                one row per class and term: where the results stand
--                                   status  sent      waiting for the reviewer
--                                           returned  sent back: fix the issues and resend
--                                           approved  the reviewer accepted them
--                                   round   how many times the results have been sent
--                                   left_count / issue_count  what was still unresolved when last sent
--                                   (a teacher may send with issues unresolved, ideally with a note)
--                                   history [{ at, by, name, action, note, round, left, issues }]
-- result_issues                     what the reviewer asked to be fixed, per child (or the whole class
--                                   when student_id is null); open until resolved_at is set
--
-- Writes go through the functions below, so a teacher cannot approve their own results.

alter table public.result_sheets add column if not exists done_at timestamptz;
alter table public.result_sheets add column if not exists done_by uuid references public.profiles(id);

create table public.result_submissions (
  id            uuid primary key default gen_random_uuid(),
  class_id      uuid not null references public.classes(id) on delete cascade,
  term_id       uuid not null references public.terms(id) on delete cascade,
  status        text not null check (status in ('sent','returned','approved')),
  round         int  not null default 1,
  sent_at       timestamptz not null default now(),
  sent_by       uuid references public.profiles(id),
  sent_note     text,
  left_count    int  not null default 0,
  issue_count   int  not null default 0,
  reviewed_at   timestamptz,
  reviewed_by   uuid references public.profiles(id),
  review_note   text,
  history       jsonb not null default '[]'::jsonb,
  unique (class_id, term_id)
);

create table public.result_issues (
  id            uuid primary key default gen_random_uuid(),
  class_id      uuid not null references public.classes(id) on delete cascade,
  term_id       uuid not null references public.terms(id) on delete cascade,
  student_id    uuid references public.students(id) on delete cascade,
  note          text not null check (length(trim(note)) > 0),
  round         int  not null default 0,
  raised_by     uuid references public.profiles(id) default auth.uid(),
  raised_at     timestamptz not null default now(),
  resolved_at   timestamptz,
  resolved_by   uuid references public.profiles(id)
);
create index result_issues_class_term on public.result_issues (class_id, term_id);

alter table public.result_submissions enable row level security;
alter table public.result_issues enable row level security;

-- everyone who teaches in the class sees where its results stand; administrators see every class
create policy "see result submissions" on public.result_submissions for select to authenticated
  using (public.teaches_class(class_id));
create policy "see result issues" on public.result_issues for select to authenticated
  using (public.teaches_class(class_id));
-- a reviewer can withdraw an issue raised by mistake
create policy "admin removes result issues" on public.result_issues for delete to authenticated
  using (public.is_admin());

-- the name shown in the history (teachers cannot read other staff profiles)
create or replace function public.staff_name(p_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select nullif(trim(full_name), '') from public.profiles where id = p_id
$$;
revoke all on function public.staff_name(uuid) from public, anon, authenticated;

create or replace function public.result_open_issues(p_class uuid, p_term uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.result_issues
  where class_id = p_class and term_id = p_term and resolved_at is null
$$;

-- The class / form teacher sends (or resends) the class's results for review.
-- p_left: children whose result is not marked done (or still has something missing) at sending.
create or replace function public.send_results(p_class uuid, p_term uuid, p_note text default null, p_left int default 0)
returns public.result_submissions language plpgsql security definer set search_path = public as $$
declare
  open_n int := public.result_open_issues(p_class, p_term);
  note   text := nullif(trim(p_note), '');
  entry  jsonb;
  out    public.result_submissions;
begin
  if not public.is_class_teacher(p_class) then
    raise exception 'Only the class / form teacher can send this class''s results.';
  end if;
  insert into public.result_submissions as s (class_id, term_id, status, round, sent_at, sent_by, sent_note, left_count, issue_count)
  values (p_class, p_term, 'sent', 1, now(), auth.uid(), note, greatest(coalesce(p_left, 0), 0), open_n)
  on conflict (class_id, term_id) do update set
    status = 'sent', round = s.round + 1, sent_at = now(), sent_by = auth.uid(), sent_note = note,
    left_count = excluded.left_count, issue_count = open_n
  returning * into out;
  entry := jsonb_build_object('at', now(), 'by', auth.uid(), 'name', public.staff_name(auth.uid()), 'action', case when out.round > 1 then 'resent' else 'sent' end,
    'note', note, 'round', out.round, 'left', out.left_count, 'issues', open_n);
  update public.result_submissions set history = history || jsonb_build_array(entry) where id = out.id returning * into out;
  return out;
end $$;

-- An administrator approves the results, or sends them back (with a note or open issues).
create or replace function public.review_results(p_class uuid, p_term uuid, p_approve boolean, p_note text default null)
returns public.result_submissions language plpgsql security definer set search_path = public as $$
declare
  note  text := nullif(trim(p_note), '');
  out   public.result_submissions;
begin
  if not public.is_admin() then raise exception 'Only an administrator can review results.'; end if;
  select * into out from public.result_submissions where class_id = p_class and term_id = p_term for update;
  if not found then raise exception 'These results have not been sent for review yet.'; end if;
  if not p_approve and note is null and public.result_open_issues(p_class, p_term) = 0 then
    raise exception 'Write what needs fixing, or raise an issue on a child, before sending the results back.';
  end if;
  if p_approve then
    -- approving accepts the results as they are: anything still open is closed by the reviewer
    update public.result_issues set resolved_at = now(), resolved_by = auth.uid()
    where class_id = p_class and term_id = p_term and resolved_at is null;
  end if;
  update public.result_submissions set
    status = case when p_approve then 'approved' else 'returned' end,
    reviewed_at = now(), reviewed_by = auth.uid(), review_note = note,
    history = history || jsonb_build_array(jsonb_build_object('at', now(), 'by', auth.uid(), 'name', public.staff_name(auth.uid()),
      'action', case when p_approve then 'approved' else 'returned' end, 'note', note, 'round', out.round,
      'issues', public.result_open_issues(p_class, p_term)))
  where id = out.id returning * into out;
  return out;
end $$;

-- The reviewer raises an issue on one child (or the whole class when p_student is null).
-- The child's result goes back to not done until the teacher marks it done again.
create or replace function public.raise_result_issue(p_class uuid, p_term uuid, p_student uuid, p_note text)
returns public.result_issues language plpgsql security definer set search_path = public as $$
declare out public.result_issues;
begin
  if not public.is_admin() then raise exception 'Only an administrator can raise issues on results.'; end if;
  if nullif(trim(p_note), '') is null then raise exception 'Write what needs fixing.'; end if;
  if p_student is not null and not exists (select 1 from public.students where id = p_student and class_id = p_class) then
    raise exception 'That child is not in this class.';
  end if;
  insert into public.result_issues (class_id, term_id, student_id, note, round, raised_by)
  values (p_class, p_term, p_student, trim(p_note),
          coalesce((select round from public.result_submissions where class_id = p_class and term_id = p_term), 0), auth.uid())
  returning * into out;
  if p_student is not null then
    update public.result_sheets set done_at = null, done_by = null where student_id = p_student and term_id = p_term;
  end if;
  return out;
end $$;

-- The teacher marks an issue fixed (or open again); the reviewer can do the same.
create or replace function public.resolve_result_issue(p_issue uuid, p_resolved boolean default true)
returns public.result_issues language plpgsql security definer set search_path = public as $$
declare out public.result_issues;
begin
  select * into out from public.result_issues where id = p_issue;
  if not found then raise exception 'That issue no longer exists.'; end if;
  if not public.is_class_teacher(out.class_id) then
    raise exception 'Only the class / form teacher or an administrator can resolve this issue.';
  end if;
  update public.result_issues set
    resolved_at = case when p_resolved then now() end,
    resolved_by = case when p_resolved then auth.uid() end
  where id = p_issue returning * into out;
  return out;
end $$;

revoke all on function public.result_open_issues(uuid, uuid) from public, anon;
revoke all on function public.send_results(uuid, uuid, text, int) from public, anon;
revoke all on function public.review_results(uuid, uuid, boolean, text) from public, anon;
revoke all on function public.raise_result_issue(uuid, uuid, uuid, text) from public, anon;
revoke all on function public.resolve_result_issue(uuid, boolean) from public, anon;
grant execute on function public.result_open_issues(uuid, uuid) to authenticated;
grant execute on function public.send_results(uuid, uuid, text, int) to authenticated;
grant execute on function public.review_results(uuid, uuid, boolean, text) to authenticated;
grant execute on function public.raise_result_issue(uuid, uuid, uuid, text) to authenticated;
grant execute on function public.resolve_result_issue(uuid, boolean) to authenticated;
