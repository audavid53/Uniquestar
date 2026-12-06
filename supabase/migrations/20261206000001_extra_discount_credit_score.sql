-- Extra discount on total tuition, and the parent credit score.
--
-- 1. Extra discount. The fee schedule's discount still stands (3 children: ₦10,000 a term;
--    4 children: half the 4th child's tuition; 5 children: the 5th child's tuition). On top of it the
--    accounts office can give an extra discount as a percentage of the family's total tuition and/or
--    a fixed amount, with a reason. fee_bills.discount stays the WHOLE discount (schedule + extra),
--    so balances, breakdown PDFs and messages keep working as before.
--
-- 2. Credit score (worked out in the app, app/src/lib/credit.js) from payment history, this term,
--    promises kept and last term's debt. Before any action is taken on a family that owes, staff
--    see the score. Withholding privileges, a fee drive or a final notice outside the policy
--    (serious and persistent default only) can be recorded only by a super admin with a reason.
--
--    family_credit  the family's record from before the app (terms paid on time / late / unpaid)
--    fee_actions    every action taken over fees, with the score at the time

-- ---------------------------------------------------------------- extra discount
alter table public.fee_bills
  add column extra_discount_pct numeric(5,2) not null default 0
    check (extra_discount_pct >= 0 and extra_discount_pct <= 100),
  add column extra_discount_amount numeric(12,2) not null default 0
    check (extra_discount_amount >= 0),
  add column extra_discount_reason text;

-- same view as before, with the extra discount at the end
create or replace view public.fee_status with (security_invoker = on) as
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
            else 100 end as pct_paid,
       b.extra_discount_pct, b.extra_discount_amount, b.extra_discount_reason
from public.fee_bills b
join public.families f on f.id = b.family_id
left join (select family_id, term_id, sum(amount) paid from public.payments
           where purpose = 'school_fees' group by 1,2) p
  on p.family_id = b.family_id and p.term_id = b.term_id;

-- s.* is fixed when a view is made: make it again so it carries the new columns
drop view public.fee_followup_status;
create view public.fee_followup_status with (security_invoker = on) as
select s.*,
       greatest(s.brought_forward - s.paid, 0) as outstanding_left,
       greatest(s.balance - greatest(s.brought_forward - s.paid, 0), 0) as current_left,
       (select max(m.created_at) from public.wa_messages m
         where m.family_id = s.family_id and m.direction = 'out'
           and m.kind in ('reminder','campaign') and m.status = 'sent') as last_reminded_at,
       (select f.created_at from public.fee_followups f where f.family_id = s.family_id order by f.created_at desc limit 1) as last_note_at,
       (select f.note from public.fee_followups f where f.family_id = s.family_id order by f.created_at desc limit 1) as last_note,
       (select f.promised_on from public.fee_followups f where f.family_id = s.family_id order by f.created_at desc limit 1) as promised_on,
       (select count(*) from public.payment_claims c
         where c.family_id = s.family_id and c.status in ('new','awaiting_approval')) as claims_waiting
from public.fee_status s;
grant select on public.fee_followup_status to authenticated, service_role;

-- ---------------------------------------------------------------- credit score
create table public.family_credit (
  family_id        uuid primary key references public.families(id) on delete cascade,
  prior_on_time    int not null default 0 check (prior_on_time >= 0),    -- terms paid in full on time before the app
  prior_late       int not null default 0 check (prior_late >= 0),       -- paid in full, but late
  prior_defaulted  int not null default 0 check (prior_defaulted >= 0),  -- left mostly unpaid
  note             text,
  updated_by       uuid references public.profiles(id),
  updated_at       timestamptz not null default now()
);
create trigger family_credit_touch before update on public.family_credit for each row execute function public.touch_updated_at();

create table public.fee_actions (
  id               uuid primary key default gen_random_uuid(),
  family_id        uuid not null references public.families(id) on delete cascade,
  term_id          uuid references public.terms(id),
  action           text not null check (action in
                     ('reminder','call','payment_plan','final_notice','withhold_privileges','fee_drive')),
  score            int check (score between 0 and 100),
  band             text check (band in ('excellent','good','fair','poor')),
  balance          numeric(12,2),
  within_policy    boolean not null,
  override_reason  text,
  note             text,
  created_by       uuid references public.profiles(id) default auth.uid(),
  created_at       timestamptz not null default now()
);
create index fee_actions_family_idx on public.fee_actions (family_id, created_at desc);

-- An action outside the policy needs a super admin and a written reason.
create or replace function public.check_fee_action()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not new.within_policy then
    if not public.is_super_admin() and auth.uid() is not null then
      raise exception 'This family''s credit score does not allow this action. Only a super admin can override it, with a reason.';
    end if;
    if length(trim(coalesce(new.override_reason, ''))) < 10 then
      raise exception 'Write the reason for going outside the credit-score policy.';
    end if;
  end if;
  return new;
end $$;
create trigger fee_actions_check before insert or update on public.fee_actions
  for each row execute function public.check_fee_action();

alter table public.family_credit enable row level security;
alter table public.fee_actions enable row level security;

create policy "finance credit record" on public.family_credit for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));

-- the action log is kept: finance adds and reads, only a super admin removes
create policy "finance sees actions" on public.fee_actions for select to authenticated
  using (public.has_role('finance'));
create policy "finance records actions" on public.fee_actions for insert to authenticated
  with check (public.has_role('finance'));
create policy "super admin removes actions" on public.fee_actions for delete to authenticated
  using (public.is_super_admin());
