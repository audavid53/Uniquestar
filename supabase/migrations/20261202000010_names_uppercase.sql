-- All names are kept in capital letters, whatever is typed.
create or replace function public.upper_names()
returns trigger language plpgsql as $$
begin
  if tg_table_name = 'students' then
    new.surname := upper(new.surname); new.first_name := upper(new.first_name); new.other_names := upper(new.other_names);
  elsif tg_table_name = 'families' then
    new.surname := upper(new.surname); new.father_name := upper(new.father_name); new.mother_name := upper(new.mother_name);
  elsif tg_table_name = 'profiles' then
    new.full_name := upper(new.full_name);
  elsif tg_table_name = 'result_sheets' then
    new.teacher_name := upper(new.teacher_name);
  end if;
  return new;
end $$;
create trigger students_upper before insert or update on public.students for each row execute function public.upper_names();
create trigger families_upper before insert or update on public.families for each row execute function public.upper_names();
create trigger profiles_upper before insert or update on public.profiles for each row execute function public.upper_names();
create trigger sheets_upper before insert or update on public.result_sheets for each row execute function public.upper_names();
