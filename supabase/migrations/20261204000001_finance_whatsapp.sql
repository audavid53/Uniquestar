-- Finance and parent communication
--   school_settings   one row: who approves payments, accountant, bank details, dates, fees term
--   payment_claims    a payment reported on WhatsApp (or recorded at the office) waiting for
--                     the proprietress to confirm before the parent gets a confirmation
--   wa_messages       every WhatsApp message in or out (Evolution API)
--   fee_followups     notes and promises from parents who owe
--   comm_templates    the growing library of parent communications
--   campaigns         one send of a template to a group of families
--   school_files      school-wide PDFs (newsletter, fee schedules) used as attachments
--   documents         letters written on the school letterhead
-- Everything here is for financial administrators (and admins) only.

create table public.school_settings (
  id                  int primary key default 1 check (id = 1),
  proprietress_name   text,
  proprietress_phone  text,                 -- approves payment confirmations
  accountant_phone    text,
  bank_name           text,
  bank_account        text,
  account_name        text,
  resumption_date     date,
  payoff_date         date,                 -- default "please clear by" date
  fees_term_id        uuid references public.terms(id),  -- term fees are being collected for
  app_url             text,                 -- links sent on WhatsApp open this address
  auto_ack            boolean not null default false,    -- thank the parent as soon as a receipt arrives
  updated_at          timestamptz not null default now()
);
insert into public.school_settings (id) values (1) on conflict do nothing;

alter table public.payments add column source text not null default 'office' check (source in ('office','whatsapp'));

create table public.payment_claims (
  id                    uuid primary key default gen_random_uuid(),
  created_at            timestamptz not null default now(),
  source                text not null default 'whatsapp' check (source in ('whatsapp','office')),
  wa_message_id         text unique,          -- WhatsApp message id: a webhook retry is not a second payment
  sender_phone          text,
  sender_name           text,
  message_text          text,
  receipt_path          text,                 -- in the private "finance" bucket
  family_id             uuid references public.families(id) on delete set null,
  term_id               uuid references public.terms(id),
  amount                numeric(12,2) check (amount is null or amount > 0),
  paid_on               date,
  method                text,
  reference             text,
  ai                    jsonb not null default '{}'::jsonb,   -- what Gemini read from the message
  match_note            text,
  status                text not null default 'new'
                        check (status in ('new','awaiting_approval','approved','sent','rejected','not_payment')),
  token                 text unique,          -- secret in the proprietress's confirmation link
  token_expires_at      timestamptz,
  approval_requested_at timestamptz,
  payoff_date           date,
  carry_forward         boolean not null default false,
  confirmation_text     text,
  payment_id            uuid references public.payments(id) on delete set null,
  approved_at           timestamptz,
  approved_via          text,
  approved_by           uuid references public.profiles(id),
  confirmation_sent_at  timestamptz,
  confirmation_wa_id    text,
  note                  text,
  error                 text,
  created_by            uuid references public.profiles(id)
);
create index payment_claims_status_idx on public.payment_claims (status, created_at desc);
create index payment_claims_family_idx on public.payment_claims (family_id);

create table public.campaigns (
  id            uuid primary key default gen_random_uuid(),
  template_id   uuid,
  term_id       uuid references public.terms(id),
  title         text not null,
  audience      text,
  total         int not null default 0,
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now()
);

create table public.wa_messages (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  direction     text not null check (direction in ('in','out')),
  phone         text,
  family_id     uuid references public.families(id) on delete set null,
  kind          text not null default 'other',   -- payment_claim, approval_request, payment_confirmation, reminder, campaign, document, ack, other
  body          text,
  file_name     text,
  wa_id         text,
  status        text not null default 'sent' check (status in ('received','sent','failed')),
  error         text,
  sent_by       uuid references public.profiles(id),
  campaign_id   uuid references public.campaigns(id) on delete set null,
  claim_id      uuid references public.payment_claims(id) on delete set null
);
create index wa_messages_family_idx on public.wa_messages (family_id, created_at desc);
create index wa_messages_campaign_idx on public.wa_messages (campaign_id);

create table public.fee_followups (
  id              uuid primary key default gen_random_uuid(),
  family_id       uuid not null references public.families(id) on delete cascade,
  term_id         uuid references public.terms(id),
  note            text not null default '',
  promised_on     date,
  promised_amount numeric(12,2),
  created_by      uuid references public.profiles(id),
  created_at      timestamptz not null default now()
);
create index fee_followups_family_idx on public.fee_followups (family_id, created_at desc);

create table public.comm_templates (
  id            uuid primary key default gen_random_uuid(),
  key           text unique,                 -- built-in templates the app relies on
  name          text not null,
  category      text not null default 'general',
  description   text,
  body          text not null default '',    -- {{placeholders}}; a line whose placeholder is empty is left out
  use_ai        boolean not null default false,
  ai_skill      text,                        -- instructions Gemini follows when it writes each message
  attachments   jsonb not null default '[]'::jsonb,
  sort_order    int not null default 100,
  active        boolean not null default true,
  updated_by    uuid references public.profiles(id),
  updated_at    timestamptz not null default now()
);
alter table public.campaigns add constraint campaigns_template_fk
  foreign key (template_id) references public.comm_templates(id) on delete set null;

create table public.school_files (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  path          text not null unique,        -- in the private "finance" bucket
  size          int,
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now()
);

create table public.documents (
  id            uuid primary key default gen_random_uuid(),
  title         text not null default '',
  recipient     text,
  doc_date      date default current_date,
  body          text not null default '',
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger documents_touch before update on public.documents for each row execute function public.touch_updated_at();
create trigger templates_touch before update on public.comm_templates for each row execute function public.touch_updated_at();
create trigger settings_touch before update on public.school_settings for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- views
-- Fee position with last term's outstanding split out. Payments clear last term's
-- outstanding first (the fee schedule asks parents to clear it before the term ends).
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

-- ---------------------------------------------------------------- RLS
alter table public.school_settings enable row level security;
alter table public.payment_claims enable row level security;
alter table public.wa_messages enable row level security;
alter table public.fee_followups enable row level security;
alter table public.comm_templates enable row level security;
alter table public.campaigns enable row level security;
alter table public.school_files enable row level security;
alter table public.documents enable row level security;

create policy "finance settings" on public.school_settings for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));
create policy "finance claims" on public.payment_claims for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));
create policy "finance messages" on public.wa_messages for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));
create policy "finance followups" on public.fee_followups for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));
create policy "finance templates" on public.comm_templates for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));
create policy "finance campaigns" on public.campaigns for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));
create policy "finance files" on public.school_files for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));
create policy "finance documents" on public.documents for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));

-- fee rates: finance can set the term's fees too
create policy "finance rates" on public.fee_rates for all to authenticated
  using (public.has_role('finance')) with check (public.has_role('finance'));

-- private bucket for receipts and school PDFs
insert into storage.buckets (id, name, public) values ('finance', 'finance', false)
on conflict (id) do nothing;
create policy "finance bucket" on storage.objects for all to authenticated
  using (bucket_id = 'finance' and public.has_role('finance'))
  with check (bucket_id = 'finance' and public.has_role('finance'));

-- ---------------------------------------------------------------- template library
-- Placeholders are filled by the app (app/src/lib/messages.js lists them).
-- Bank details, phone numbers and dates come from school_settings, so they are
-- typed once in Finance -> Settings.
insert into public.comm_templates (key, name, category, description, sort_order, attachments, body) values
('fees_packet', 'End-of-term fees packet', 'fees',
 'Sent at the end of term with the newsletter, the fee schedule and each family''s personal fees breakdown.', 10,
 '[{"type":"fees_breakdown","label":"Your Personal Fees Breakdown"}]'::jsonb,
$t$Dear {{parent_name}},

As {{previous_term}} comes to a close, thank you for your support and for partnering with us in your {{child_word}}'s education. We wish your family a restful holiday.

Please find attached:
{{attachment_list}}

Here is a summary of your fees breakdown:
{{fee_lines}}
Total scheduled fees — {{total_scheduled}}
Approved adjustment — {{adjustment}}
Discount — {{discount}}
Outstanding fees — {{outstanding}}
Grand total — {{grand_total}}
Payments already recorded — {{paid}}
Balance due — *{{balance_after_payments}}*

*Payment details*
{{bank_name}}
{{bank_account}}
{{account_name}}

*Please Note:* Please clear any outstanding {{previous_term}} fees before the end of the term.

Learners resume on {{resumption_date}}. At least 60% of total fees should be paid before classes resume.

Learners will be checked in with evidence of fees payment on the first day of resumption.

Please direct all financial transactions to the Accountant on {{accountant_phone}}.

*From the office of the Accountant*
*Unique Star International School*$t$),

('payment_confirmation', 'Payment confirmation', 'fees',
 'Sent to a parent after the proprietress confirms their payment.', 20, '[]'::jsonb,
$t$Good day, {{parent_name}}.

We confirm receipt of your school fees payment of {{amount}}. Thank you for the sacrifices you make and for your continued commitment to your {{child_word}}'s growth.

{{balance_paragraph}}

Learners will be checked in with evidence of fees payment on the first day of resumption. The next term resumes on {{resumption_date}}.

Please direct all financial transactions to the Accountant on {{accountant_phone}}.

Thank you.

*From the office of the accountant*
*Unique Star School*$t$),

('fees_reminder', 'Fees reminder', 'fees',
 'A polite reminder to a family that still owes.', 30, '[]'::jsonb,
$t$Dear {{parent_name}},

This is a kind reminder from Unique Star International School about {{term_name}} {{session}} school fees for {{children_names}}.

Outstanding from last term — {{outstanding_left}}
This term's fees — {{fees_after_discount}}
Paid so far — {{paid}}
Balance — *{{balance}}*

*Payment details*
{{bank_name}}
{{bank_account}}
{{account_name}}

Once you pay, please send your receipt to this number so we can confirm it.

Please direct all financial transactions to the Accountant on {{accountant_phone}}.

*From the office of the Accountant*
*Unique Star International School*$t$),

('fees_breakdown', 'School fees breakdown', 'fees',
 'Each family''s fees for the term with their personal breakdown attached.', 40,
 '[{"type":"fees_breakdown","label":"Your Personal Fees Breakdown"}]'::jsonb,
$t$Dear {{parent_name}},

Please find attached your personal school fees breakdown for {{term_name}}, {{session}} session.

{{fee_lines}}
Discount — {{discount}}
Outstanding fees — {{outstanding}}
Payments already recorded — {{paid}}
Balance due — *{{balance}}*

*Payment details*
{{bank_name}}
{{bank_account}}
{{account_name}}

At least 60% of total fees should be paid before classes resume on {{resumption_date}}.

*From the office of the Accountant*
*Unique Star International School*$t$),

('general', 'General announcement', 'general',
 'Any notice to parents. Type the message once; each parent''s name is filled in.', 90, '[]'::jsonb,
$t$Dear {{parent_name}},

[Type the announcement here.]

Thank you.

*Unique Star International School*$t$)
on conflict (key) do nothing;

insert into public.comm_templates (key, name, category, description, sort_order, use_ai, ai_skill, body) values
('end_of_year', 'End of year message', 'end_of_term',
 'A warm end-of-session thank-you, written for each family by Gemini.', 50, true,
$s$Write a warm, short WhatsApp message from Unique Star International School to this parent at the end of the academic session.
- Address the parent by the name given.
- Thank them for partnering with the school this session and mention each child by first name and class.
- Wish the family a restful holiday and give the resumption date if one is provided.
- If the family still owes fees, add one gentle sentence asking them to clear the balance before resumption, with the amount. Do not mention money if the balance is zero.
- Use plain, polite Nigerian school English. No emojis except at most one at the end. Under 120 words.
- End with two lines in WhatsApp bold: *From the office of the Proprietress* and *Unique Star International School*.$s$,
$t$Dear {{parent_name}},

As the {{session}} session comes to a close, thank you for partnering with us in the education of {{children_names}}. We wish your family a restful holiday.

Learners resume on {{resumption_date}}.

*From the office of the Proprietress*
*Unique Star International School*$t$)
on conflict (key) do nothing;
