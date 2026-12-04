-- Super administrators, payment purposes and splits, and records that cannot be lost.
--
--   * profiles.super_admin: the school's owners (set in the database, never from the app).
--     A super admin is also an admin. Only a super admin can:
--       - change or delete a payment once it is confirmed (or its confirmation),
--       - delete a letter or certificate, a sent-message record or a copy of a sent PDF,
--       - confirm a payment from inside the app.
--   * payments.purpose: school fees, uniform, lesson, books or other (with a description).
--     One amount from a parent can be split into several rows sharing a group_id.
--     Only school fees count towards the fees balance.
--   * payment_claims.items: the parts of a reported payment that are not school fees.

-- ---------------------------------------------------------------- super admins
alter table public.profiles add column super_admin boolean not null default false;

create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and super_admin)
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and (role = 'admin' or super_admin))
$$;

create or replace function public.has_role(r text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and (role = 'admin' or super_admin or r = any (roles)))
$$;

-- admins change roles and duties; super admin only in the database (auth.uid() is null there)
create or replace function public.protect_profile_role()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.role is distinct from old.role or new.roles is distinct from old.roles) and not public.is_admin() then
    raise exception 'only an admin can change roles';
  end if;
  if new.super_admin is distinct from old.super_admin and auth.uid() is not null then
    raise exception 'super administrators are set by the school owner in the database';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- payment purposes and splits
alter table public.payments
  add column purpose text not null default 'school_fees'
    check (purpose in ('school_fees','uniform','lesson','books','other')),
  add column description text,
  add column group_id uuid,                       -- rows split from one amount the parent paid
  add column confirmed boolean not null default false;  -- the proprietress confirmed it
create index payments_group_idx on public.payments (group_id);

-- only school fees count towards the fees balance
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
            else 100 end as pct_paid
from public.fee_bills b
join public.families f on f.id = b.family_id
left join (select family_id, term_id, sum(amount) paid from public.payments
           where purpose = 'school_fees' group by 1,2) p
  on p.family_id = b.family_id and p.term_id = b.term_id;

-- a confirmed payment is changed or removed only by a super admin
drop policy "finance payments" on public.payments;
create policy "finance sees payments" on public.payments for select to authenticated
  using (public.has_role('finance'));
create policy "finance records payments" on public.payments for insert to authenticated
  with check (public.has_role('finance') and (not confirmed or public.is_super_admin()));
create policy "change unconfirmed payments" on public.payments for update to authenticated
  using ((public.has_role('finance') and not confirmed) or public.is_super_admin())
  with check ((public.has_role('finance') and not confirmed) or public.is_super_admin());
create policy "delete unconfirmed payments" on public.payments for delete to authenticated
  using ((public.has_role('finance') and not confirmed) or public.is_super_admin());

alter table public.payment_claims
  add column items jsonb not null default '[]'::jsonb,  -- [{purpose, amount, description}] not school fees
  add column group_id uuid;
drop policy "finance claims" on public.payment_claims;
create policy "finance sees claims" on public.payment_claims for select to authenticated
  using (public.has_role('finance'));
create policy "finance adds claims" on public.payment_claims for insert to authenticated
  with check (public.has_role('finance') and status in ('new','awaiting_approval'));
create policy "change open claims" on public.payment_claims for update to authenticated
  using ((public.has_role('finance') and status not in ('approved','sent')) or public.is_super_admin())
  with check ((public.has_role('finance') and status not in ('approved','sent')) or public.is_super_admin());
create policy "delete claims" on public.payment_claims for delete to authenticated
  using (public.is_super_admin());

-- ---------------------------------------------------------------- records that stay
-- letters and certificates: kept; sent ones remember when and to whom
alter table public.documents
  add column sent_at timestamptz,
  add column sent_log jsonb not null default '[]'::jsonb;   -- [{at, to, phone, path}]
drop policy "finance documents" on public.documents;
create policy "finance sees documents" on public.documents for select to authenticated
  using (public.has_role('finance'));
create policy "finance writes documents" on public.documents for insert to authenticated
  with check (public.has_role('finance'));
create policy "finance edits documents" on public.documents for update to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));
create policy "super admin deletes documents" on public.documents for delete to authenticated
  using (public.is_super_admin());

-- every WhatsApp message; a sent PDF keeps a copy in the finance bucket
alter table public.wa_messages add column file_path text;
drop policy "finance messages" on public.wa_messages;
create policy "finance sees messages" on public.wa_messages for select to authenticated
  using (public.has_role('finance'));
create policy "finance logs messages" on public.wa_messages for insert to authenticated
  with check (public.has_role('finance'));
create policy "finance updates messages" on public.wa_messages for update to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));
create policy "super admin deletes messages" on public.wa_messages for delete to authenticated
  using (public.is_super_admin());

drop policy "finance bucket" on storage.objects;
create policy "finance bucket read" on storage.objects for select to authenticated
  using (bucket_id = 'finance' and public.has_role('finance'));
create policy "finance bucket add" on storage.objects for insert to authenticated
  with check (bucket_id = 'finance' and public.has_role('finance'));
create policy "finance bucket change" on storage.objects for update to authenticated
  using (bucket_id = 'finance' and public.has_role('finance') and (name not like 'sent/%' or public.is_super_admin()))
  with check (bucket_id = 'finance' and public.has_role('finance'));
create policy "finance bucket remove" on storage.objects for delete to authenticated
  using (bucket_id = 'finance' and public.has_role('finance') and (name not like 'sent/%' or public.is_super_admin()));

-- ---------------------------------------------------------------- receipt thank-you
alter table public.school_settings add column ack_delay_seconds int not null default 60
  check (ack_delay_seconds between 0 and 110);

-- ---------------------------------------------------------------- form teachers: who has entered marks
-- The teachers of each subject in a class, for its class / form teacher (teachers can only read
-- their own profile, so this returns names only).
create or replace function public.class_subject_teachers(p_class uuid)
returns table (subject_id uuid, teacher text) language sql stable security definer set search_path = public as $$
  select ta.subject_id, string_agg(coalesce(nullif(trim(p.full_name), ''), 'Teacher'), ' / ' order by ta.requested_at)
  from public.teacher_assignments ta
  join public.profiles p on p.id = ta.teacher_id
  where ta.class_id = p_class and ta.subject_id is not null and ta.approved
    and public.is_class_teacher(p_class)
  group by ta.subject_id
$$;
revoke all on function public.class_subject_teachers(uuid) from public, anon;
grant execute on function public.class_subject_teachers(uuid) to authenticated;

-- ---------------------------------------------------------------- payment confirmation wording
update public.comm_templates set body = $t$Good day, {{parent_name}}.

We confirm receipt of your {{payment_description}}. {{cleared_sentence?}}We appreciate the sacrifices you make and your continued commitment to your {{child_word}}'s growth.

{{balance_paragraph}}

{{commitment_sentence}}

*Please note:*
Learners will be required to present evidence of fees payment upon check-in on the first day of resumption.

Please direct all financial transactions to the Accountant on {{accountant_phone}}.

Thank you.

*From the office of the accountant*
*Unique Star School*$t$,
  description = 'Sent to both parents (one after the other) once the proprietress confirms their payment.'
where key = 'payment_confirmation';
