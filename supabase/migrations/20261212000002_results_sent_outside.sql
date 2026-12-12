-- Parent messages → Results: results sent outside the app, resends, and results sent incomplete.
--
-- result_notices.by_hand        marked as sent by hand (the result went outside the app)
-- result_notices.resends        how many times the result was sent again (after editing it)
-- result_notices.left_when_sent what was still missing when it was sent anyway (empty: complete)
-- Finance staff can undo a "marked as sent" (super admins can already remove any notice).

alter table public.result_notices add column if not exists by_hand boolean not null default false;
alter table public.result_notices add column if not exists resends int not null default 0;
alter table public.result_notices add column if not exists left_when_sent text[] not null default '{}';

create policy "finance undoes results marked as sent" on public.result_notices for delete to authenticated
  using (public.has_role('finance') and by_hand);
