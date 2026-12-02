-- Emails listed here become admins when they sign up. Rows are added with SQL
-- (never committed); the table is invisible to the API (RLS on, no policies).
create table public.admin_emails (email text primary key);
alter table public.admin_emails enable row level security;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, phone, role)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'full_name', ''),
          new.raw_user_meta_data->>'phone',
          case when exists (select 1 from public.admin_emails a where lower(a.email) = lower(new.email))
               then 'admin' else 'teacher' end);
  if new.raw_user_meta_data ? 'class_id' then
    insert into public.teacher_classes (teacher_id, class_id)
    select new.id, c.id from public.classes c
    where c.id::text = new.raw_user_meta_data->>'class_id'
    on conflict do nothing;
  end if;
  return new;
end $$;
