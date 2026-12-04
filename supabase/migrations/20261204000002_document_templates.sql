-- Document templates in "Letters & documents": a letter is free text; other kinds
-- (starting with the transfer certificate) are forms whose answers live in `data`.
alter table public.documents
  add column kind text not null default 'letter',
  add column data jsonb not null default '{}'::jsonb,
  add column student_id uuid references public.students(id) on delete set null;

-- certificate numbers (e.g. TC/2026/001) are never issued twice
create unique index documents_serial_key on public.documents (kind, (data->>'serial'))
  where data ? 'serial' and data->>'serial' <> '';
create index documents_student_idx on public.documents (student_id);

-- financial administrators already see every child; the certificate shows the passport photo
create policy "finance reads photos" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.has_role('finance'));
