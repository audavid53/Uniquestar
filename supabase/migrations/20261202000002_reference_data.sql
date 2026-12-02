-- Reference data taken from the "Fee Setup" sheet and the school's result templates.

insert into public.terms (session, name, is_current) values
  ('2026/2027', '1st Term', false),
  ('2026/2027', '2nd Term', true),
  ('2026/2027', '3rd Term', false);

insert into public.classes (name, sort_order, section, template_key, fee_band, next_class, print_label) values
  ('Crèche',      1, 'creche',      'pre_nursery', 'Crèche',           'Pre-Nursery', 'CRÈCHE'),
  ('Pre-Nursery', 2, 'pre_nursery', 'pre_nursery', 'Pre-Nursery',      'Nursery 1',   'PRE NURSERY'),
  ('Nursery 1',   3, 'nursery',     'nursery',     'Nursery',          'Nursery 2',   'NURSERY 1'),
  ('Nursery 2',   4, 'nursery',     'nursery',     'Nursery',          'Transition',  'NURSERY 2'),
  ('Transition',  5, 'nursery',     'nursery',     'Primary',          'Primary 1',   'TRANSITION'),
  ('Primary 1',   6, 'primary',     'jss',         'Primary',          'Primary 2',   'PRIMARY 1'),
  ('Primary 2',   7, 'primary',     'jss',         'Primary',          'Primary 3',   'PRIMARY 2'),
  ('Primary 3',   8, 'primary',     'jss',         'Primary',          'Primary 4',   'PRIMARY 3'),
  ('Primary 4',   9, 'primary',     'jss',         'Primary',          'Primary 5',   'PRIMARY 4'),
  ('Primary 5',  10, 'primary',     'jss',         'Primary',          'Primary 6',   'PRIMARY 5'),
  ('Primary 6',  11, 'primary',     'jss',         'Primary',          'JSS 1',       'PRIMARY 6'),
  ('JSS 1',      12, 'jss',         'jss',         'Junior Secondary', 'JSS 2',       'JSS 1'),
  ('JSS 2',      13, 'jss',         'jss',         'Junior Secondary', 'JSS 3',       'JSS 2'),
  ('JSS 3',      14, 'jss',         'jss',         'JSS 3',            'SS 1',        'JSS 3'),
  ('SS 1',       15, 'ss',          'ss',          'Senior Secondary', 'SS 2',        'SS 1'),
  ('SS 2',       16, 'ss',          'ss',          'Senior Secondary', 'SS 3',        'SS 2'),
  ('SS 3',       17, 'ss',          'ss',          'SS 3',             null,          'SS 3');

-- Subjects, in the order printed on each template.
with lists(section, subjects) as (values
  ('pre_nursery', array['LANGUAGE ART','NUMBER WORK','BASIC SCIENCE','CREATIVE ART','SOCIAL STUDIES',
     'PHYSICAL AND HEALTH EDUCATION','SENSORIAL','CHRISTIAN RELIGIOUS KNOWLEDGE','SHADES AND COLOUR']),
  ('nursery', array['LETTER CONCEPT','NUMBER WORK','ELEMENTARY SCIENCE','SOCIAL STUDIES',
     'PHYSICAL AND HEALTH EDUCATION','CREATIVE ART','SENSORIAL','CHRISTIAN RELIGIOUS KNOWLEDGE',
     'SHAPES AND COLOURS','DICTION']),
  -- No primary template was supplied: a standard list on the JSS layout. Teachers can edit it.
  ('primary', array['MATHEMATICS','ENGLISH LANGUAGE','BASIC SCIENCE AND TECHNOLOGY','SOCIAL STUDIES',
     'CIVIC EDUCATION','CULTURAL AND CREATIVE ARTS','PHYSICAL AND HEALTH EDUCATION',
     'CHRISTIAN RELIGIOUS STUDIES','COMPUTER STUDIES','QUANTITATIVE REASONING','VERBAL REASONING','DICTION']),
  ('jss', array['MATHEMATICS','ENGLISH LANGUAGE','INTERMEDIATE SCIENCE','DIGITAL TECHNOLOGY',
     'CULTURAL AND CREATIVE ARTS','PHYSICAL & HEALTH EDUCATION','SOCIAL AND CITIZENSHIP STUDIES',
     'CHRISTIAN RELIGIOUS STUDIES','PRE-VOCATIONAL STUDIES','NIGERIAN HISTORY','BUSINESS STUDIES','DICTION']),
  ('ss', array['ENGLISH LANGUAGE','MATHEMATICS','CITIZENSHIP & HERITAGE STUDIES','DIGITAL TECHNOLOGY',
     'BIOLOGY','CHEMISTRY','PHYSICS','AGRICULTURE','FURTHER MATHEMATICS','ECONOMICS',
     'CHRISTIAN RELIGIOUS STUDIES','LITERATURE IN ENGLISH','FINANCIAL ACCOUNTING','GOVERNMENT',
     'MARKETING','DICTION'])
)
insert into public.subjects (class_id, name, sort_order)
select c.id, s.name, s.ord
from public.classes c
join lists l on l.section = case when c.section = 'creche' then 'pre_nursery' else c.section end
cross join lateral unnest(l.subjects) with ordinality as s(name, ord);

-- 2nd term 2026/27 fee schedule (Fee Setup sheet).
insert into public.fee_rates (term_id, fee_band, total_fees, tuition)
select t.id, r.band, r.total, r.tuition
from public.terms t,
  (values ('Crèche', 54000, 40000), ('Pre-Nursery', 66000, 50000), ('Nursery', 68000, 50000),
          ('Primary', 74000, 50000), ('Junior Secondary', 79000, 55000),
          ('Senior Secondary', 85000, 55000), ('JSS 3', 168000, 110000), ('SS 3', 180000, 110000))
  as r(band, total, tuition)
where t.session = '2026/2027' and t.name = '2nd Term';
