-- Nursery subjects in broadsheet order, adding Phonics and Calligraphy.
with ord(name, pos) as (values ('LETTER CONCEPT',1),('PHONICS',2),('NUMBER WORK',3),('ELEMENTARY SCIENCE',4),('SOCIAL STUDIES',5),
  ('PHYSICAL AND HEALTH EDUCATION',6),('CREATIVE ART',7),('SENSORIAL',8),('CHRISTIAN RELIGIOUS KNOWLEDGE',9),('SHAPES AND COLOURS',10),('DICTION',11),('CALLIGRAPHY',12))
insert into public.subjects (class_id, name, sort_order)
select c.id, o.name, o.pos from public.classes c cross join ord o where c.section = 'nursery'
on conflict (class_id, name) do update set sort_order = excluded.sort_order;
