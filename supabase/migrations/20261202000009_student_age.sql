-- Teachers record age as written on the broadsheet ("4" or "4+") instead of a date of birth.
alter table public.students add column age text check (age ~ '^[0-9]{1,2}\+?$');
