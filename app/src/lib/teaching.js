// Teaching assignments: one line per class + subject (subject_id null = class teacher).
// Pure helpers shared by the teacher's request screen and the admin tools (unit-tested).

export const lineKey = (classId, subjectId) => `${classId}|${subjectId || ''}`;

/**
 * JSS and SS have a form teacher instead of a class teacher: they cross-check the class list,
 * parents and scores, write the comments and print the result sheets, and usually also teach
 * some subjects, so in secondary the form-teacher line sits alongside subject lines.
 */
export const isSecondary = (cls) => cls?.section === 'jss' || cls?.section === 'ss';
export const leadTitle = (cls) => (isSecondary(cls) ? 'Form teacher' : 'Class teacher');
export const leadDuty = (cls) => (isSecondary(cls)
  ? 'Cross-checks the class list, parents and every subject\'s scores, writes the comments and prints the result sheets'
  : 'Children, parents, photos, every subject\'s scores and the result sheets');
export const keyOf = (row) => lineKey(row.class_id, row.subject_id);
export const parseKey = (key) => {
  const [class_id, subject_id] = key.split('|');
  return { class_id, subject_id: subject_id || null };
};

/** Approved lines -> one entry per class: class teacher (full) or the list of subjects. */
export function assignmentsFrom(rows, classes) {
  const byClass = new Map();
  for (const r of rows || []) {
    if (!r.approved) continue;
    const a = byClass.get(r.class_id) || { full: false, subjectIds: [] };
    if (r.subject_id) a.subjectIds.push(r.subject_id); else a.full = true;
    byClass.set(r.class_id, a);
  }
  return [...byClass]
    .map(([id, a]) => ({ cls: classes.find((c) => c.id === id), full: a.full, subjectIds: a.full ? null : a.subjectIds }))
    .filter((a) => a.cls)
    .sort((x, y) => x.cls.sort_order - y.cls.sort_order);
}

/**
 * Lines grouped by class, in school order, for showing a teacher's list:
 * [{ cls, lines: [{ ...row, label }] }]
 */
export function groupByClass(rows, classes, subjects) {
  const name = (id) => subjects.find((s) => s.id === id)?.name || 'Subject';
  const order = (id) => subjects.find((s) => s.id === id)?.sort_order ?? 0;
  const groups = new Map();
  for (const r of rows || []) {
    const cls = classes.find((c) => c.id === r.class_id);
    if (!cls) continue;
    if (!groups.has(cls.id)) groups.set(cls.id, { cls, lines: [] });
    groups.get(cls.id).lines.push({
      ...r,
      label: r.subject_id ? name(r.subject_id) : isSecondary(cls) ? 'Form teacher (class list, scores and comments)' : 'Class teacher (all subjects)',
    });
  }
  for (const g of groups.values()) g.lines.sort((a, b) => (a.subject_id ? 1 : 0) - (b.subject_id ? 1 : 0) || order(a.subject_id) - order(b.subject_id));
  return [...groups.values()].sort((a, b) => a.cls.sort_order - b.cls.sort_order);
}

/** Short text for one teacher: "SS 1 class teacher · Biology (SS 1, SS 2)". */
export function summary(rows, classes, subjects) {
  const parts = [];
  const bySubject = new Map();
  for (const g of groupByClass(rows, classes, subjects)) {
    for (const l of g.lines) {
      if (!l.subject_id) parts.push(`${g.cls.name} ${leadTitle(g.cls).toLowerCase()}`);
      else {
        const k = l.label;
        bySubject.set(k, [...(bySubject.get(k) || []), g.cls.name]);
      }
    }
  }
  for (const [subject, list] of bySubject) parts.push(`${subject[0]}${subject.slice(1).toLowerCase()} (${list.join(', ')})`);
  return parts.join(' · ');
}

/**
 * Choosing class teacher covers every subject, so subject ticks in that class are dropped.
 * A secondary form teacher keeps their subject ticks: they show who teaches what.
 */
export function normalise(keys, classes = []) {
  const out = new Set(keys);
  const secondary = new Set(classes.filter(isSecondary).map((c) => c.id));
  const full = new Set([...out].map(parseKey).filter((l) => !l.subject_id && !secondary.has(l.class_id)).map((l) => l.class_id));
  for (const k of out) {
    const l = parseKey(k);
    if (l.subject_id && full.has(l.class_id)) out.delete(k);
  }
  return out;
}

/** Who holds one class line (approved only), for the admin's by-class view. */
export function holders(rows, classId, subjectId) {
  return (rows || []).filter((r) => r.approved && r.class_id === classId && (r.subject_id || null) === (subjectId || null)).map((r) => r.teacher_id);
}
