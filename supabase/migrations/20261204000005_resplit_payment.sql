-- Split a payment that is already recorded (e.g. ₦88,000 saved as school fees, of which ₦22,000
-- was for uniforms). Runs with the caller's rights, so row-level security still decides:
-- finance staff can re-split unconfirmed payments, only a super admin a confirmed one.
-- All rows of the payment (its group) are replaced in one step, keeping date, method,
-- reference, who recorded it and whether it is confirmed; its confirmation request follows.
create or replace function public.resplit_payment(p_payment uuid, p_items jsonb)
returns setof public.payments language plpgsql security invoker set search_path = public as $$
declare
  r public.payments;
  g uuid;
  old_ids uuid[];
  total numeric;
  extra numeric := 0;
  it jsonb;
  n int;
  first_id uuid;
begin
  select * into r from public.payments where id = p_payment;
  if not found then raise exception 'Payment not found'; end if;
  g := coalesce(r.group_id, gen_random_uuid());
  select array_agg(id), sum(amount) into old_ids, total from public.payments
   where id = r.id or (r.group_id is not null and group_id = r.group_id and family_id = r.family_id);

  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if coalesce(it->>'purpose', '') not in ('uniform', 'lesson', 'books', 'other') then
      raise exception 'Unknown part "%"', it->>'purpose';
    end if;
    if coalesce((it->>'amount')::numeric, 0) <= 0 then raise exception 'Each part needs an amount'; end if;
    if it->>'purpose' = 'other' and coalesce(trim(it->>'description'), '') = '' then
      raise exception 'Say what the "other" part is for';
    end if;
    extra := extra + (it->>'amount')::numeric;
  end loop;
  if extra > total then
    raise exception 'The parts add up to more than the % received', to_char(total, 'FM999,999,999');
  end if;

  -- its confirmation requests keep pointing at the payment
  update public.payment_claims set group_id = g where payment_id = any (old_ids);

  delete from public.payments where id = any (old_ids);
  get diagnostics n = row_count;
  if n <> coalesce(array_length(old_ids, 1), 0) then
    raise exception 'This payment is confirmed. Only a super admin can change it.';
  end if;

  if total - extra > 0 then
    insert into public.payments (family_id, term_id, amount, paid_on, method, reference, recorded_by, source, purpose, group_id, confirmed)
    values (r.family_id, r.term_id, total - extra, r.paid_on, r.method, r.reference, r.recorded_by, r.source, 'school_fees', g, r.confirmed)
    returning id into first_id;
  end if;
  insert into public.payments (family_id, term_id, amount, paid_on, method, reference, recorded_by, source, purpose, description, group_id, confirmed)
  select r.family_id, r.term_id, (i->>'amount')::numeric, r.paid_on, r.method, r.reference, r.recorded_by, r.source,
         i->>'purpose', nullif(trim(i->>'description'), ''), g, r.confirmed
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i;
  if first_id is null then
    select id into first_id from public.payments where group_id = g order by created_at limit 1;
  end if;

  update public.payment_claims
     set payment_id = first_id,
         items = (select coalesce(jsonb_agg(jsonb_build_object('purpose', i->>'purpose', 'amount', (i->>'amount')::numeric,
                                                               'description', nullif(trim(i->>'description'), ''))), '[]'::jsonb)
                    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i)
   where group_id = g and family_id = r.family_id;

  return query select * from public.payments where group_id = g order by (purpose <> 'school_fees'), created_at;
end $$;
revoke all on function public.resplit_payment(uuid, jsonb) from public, anon;
grant execute on function public.resplit_payment(uuid, jsonb) to authenticated, service_role;

-- payments whose confirmation already went out (before payments.confirmed existed) are confirmed
update public.payments p set confirmed = true
  from public.payment_claims c
 where c.payment_id = p.id and c.status in ('approved', 'sent') and not p.confirmed;
