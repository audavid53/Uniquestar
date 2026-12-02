-- Primary is now called Grade (Grade 1-5); Primary 6 is removed.
-- Grade subjects: drop Quantitative and Verbal Reasoning, add Pre-Vocational
-- Studies and Nigerian History.

delete from public.classes where name = 'Primary 6';

update public.classes
set name = replace(name, 'Primary', 'Grade'),
    print_label = replace(print_label, 'PRIMARY', 'GRADE'),
    next_class = case when name = 'Primary 5' then 'JSS 1' else replace(next_class, 'Primary', 'Grade') end
where section = 'primary';

update public.classes set next_class = 'Grade 1' where name = 'Transition';

delete from public.subjects s using public.classes c
where s.class_id = c.id and c.section = 'primary'
  and s.name in ('QUANTITATIVE REASONING', 'VERBAL REASONING');

with ord(name, pos) as (values
  ('MATHEMATICS',1),('ENGLISH LANGUAGE',2),('BASIC SCIENCE AND TECHNOLOGY',3),('SOCIAL STUDIES',4),
  ('CIVIC EDUCATION',5),('CULTURAL AND CREATIVE ARTS',6),('PHYSICAL AND HEALTH EDUCATION',7),
  ('CHRISTIAN RELIGIOUS STUDIES',8),('COMPUTER STUDIES',9),('PRE-VOCATIONAL STUDIES',10),
  ('NIGERIAN HISTORY',11),('DICTION',12))
insert into public.subjects (class_id, name, sort_order)
select c.id, o.name, o.pos from public.classes c cross join ord o where c.section = 'primary'
on conflict (class_id, name) do update set sort_order = excluded.sort_order;
