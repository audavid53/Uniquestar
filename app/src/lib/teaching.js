// Teaching assignments: one line per class + subject (subject_id null = class teacher).
// Pure helpers shared by the teacher's request screen and the admin tools (unit-tested).

export const lineKey = (classId, subjectId) => `${classId}|${subjectId || ''}`;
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
    groups.get(cls.id).lines.push({ ...r, label: r.subject_id ? name(r.subject_id) : 'Class teacher (all subjects)' });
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
      if (!l.subject_id) parts.push(`${g.cls.name} class teacher`);
      else {
        const k = l.label;
        bySubject.set(k, [...(bySubject.get(k) || []), g.cls.name]);
      }
    }
  }
  for (const [subject, list] of bySubject) parts.push(`${subject[0]}${subject.slice(1).toLowerCase()} (${list.join(', ')})`);
  return parts.join(' · ');
}

/** Choosing class teacher covers every subject, so subject ticks in that class are dropped. */
export function normalise(keys) {
  const out = new Set(keys);
  const full = new Set([...out].map(parseKey).filter((l) => !l.subject_id).map((l) => l.class_id));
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
