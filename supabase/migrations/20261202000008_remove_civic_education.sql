-- Grade classes no longer take Civic Education.
delete from public.subjects s using public.classes c
where s.class_id = c.id and c.section = 'primary' and s.name = 'CIVIC EDUCATION';
update public.subjects s set sort_order = s.sort_order - 1
from public.classes c where s.class_id = c.id and c.section = 'primary' and s.sort_order > 5;
