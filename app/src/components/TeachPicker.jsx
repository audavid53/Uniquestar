import React, { useState } from 'react';
import { isSecondary, leadDuty, leadTitle, lineKey } from '../lib/teaching.js';

/**
 * Pick any number of classes, and in each either "class teacher" or some subjects.
 * In JSS/SS the lead is the form teacher, who can also tick the subjects they teach.
 * value: Set of line keys; onChange(nextSet). fixed: keys already held (shown ticked, can't be unticked here).
 */
export default function TeachPicker({ classes, subjects, value, onChange, fixed = new Set() }) {
  const [open, setOpen] = useState(() => new Set(classes.filter((c) => [...value].some((k) => k.startsWith(c.id + '|'))).map((c) => c.id)));

  const has = (k) => value.has(k) || fixed.has(k);
  function toggle(k, on) {
    const next = new Set(value);
    if (on) next.add(k); else next.delete(k);
    onChange(next);
  }
  function toggleOpen(id) {
    const next = new Set(open);
    next.has(id) ? next.delete(id) : next.add(id);
    setOpen(next);
  }

  return (
    <div className="picker">
      {classes.map((c) => {
        const classSubjects = subjects.filter((s) => s.class_id === c.id);
        const fullKey = lineKey(c.id, null);
        const full = has(fullKey);
        const form = isSecondary(c);
        const mine = classSubjects.filter((s) => has(lineKey(c.id, s.id))).length;
        const picked = full && !form ? classSubjects.length : mine;
        const tag = full ? (form && mine ? `Form teacher + ${mine} subject${mine === 1 ? '' : 's'}` : leadTitle(c))
          : picked ? `${picked} subject${picked === 1 ? '' : 's'}` : 'Choose';
        const showSubjects = !full || form;
        const isOpen = open.has(c.id);
        return (
          <div key={c.id} className={`pick-class ${picked || full ? 'on' : ''}`}>
            <button type="button" className="pick-head" onClick={() => toggleOpen(c.id)} aria-expanded={isOpen}>
              <b>{c.name}</b>
              <span className="tag">{tag}</span>
              <span className="chev">{isOpen ? '⌃' : '⌄'}</span>
            </button>
            {isOpen && (
              <div className="pick-body">
                <label className="check strong">
                  <input type="checkbox" checked={full} disabled={fixed.has(fullKey)} onChange={(e) => toggle(fullKey, e.target.checked)} />
                  <span>I'm the {leadTitle(c).toLowerCase()}<br /><small>{leadDuty(c)}</small></span>
                </label>
                {showSubjects && classSubjects.length > 0 && <div className="pick-or">{form ? (full ? 'and the subjects I teach here' : 'and / or the subjects I teach here') : 'or only these subjects'}</div>}
                {showSubjects && classSubjects.map((s) => {
                  const k = lineKey(c.id, s.id);
                  return (
                    <label key={s.id} className="check">
                      <input type="checkbox" checked={has(k)} disabled={fixed.has(k)} onChange={(e) => toggle(k, e.target.checked)} />
                      {s.name}
                    </label>
                  );
                })}
                {showSubjects && !classSubjects.length && <p className="note" style={{ textAlign: 'left' }}>No subjects listed for {c.name} yet.</p>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
