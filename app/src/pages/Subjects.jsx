import React, { useState } from 'react';
import { supabase } from '../supabase.js';
import { HEADS } from '../roles.js';

const GROUP = { creche: 'nursery', pre_nursery: 'nursery', nursery: 'nursery', primary: 'primary', jss: 'secondary', ss: 'secondary' };

/** Heads of Nursery / Primary / Secondary keep each class's subject list. */
export default function Subjects({ ctx }) {
  const { classes, subjects, isAdmin, duties, notify, reload } = ctx;
  const groups = isAdmin ? ['nursery', 'primary', 'secondary'] : duties.map((d) => HEADS[d]).filter(Boolean);
  const mine = classes.filter((c) => groups.includes(GROUP[c.section]));
  const [classId, setClassId] = useState(mine[0]?.id);
  const [name, setName] = useState('');
  const list = subjects.filter((s) => s.class_id === classId).sort((a, b) => a.sort_order - b.sort_order);
  const cls = mine.find((c) => c.id === classId);

  async function add() {
    if (!name.trim()) return;
    const { error } = await supabase.from('subjects').insert({ class_id: classId, name: name.trim().toUpperCase(), sort_order: (list.at(-1)?.sort_order || 0) + 1 });
    if (error) return notify(error.message);
    setName(''); notify('Subject added ✓'); reload();
  }
  async function remove(s) {
    if (!window.confirm(`Remove ${s.name} from ${cls.name}? Any marks already entered for it will be deleted.`)) return;
    const { error } = await supabase.from('subjects').delete().eq('id', s.id);
    if (error) return notify(error.message);
    reload();
  }
  async function move(s, dir) {
    const i = list.indexOf(s); const other = list[i + dir];
    if (!other) return;
    const a = await supabase.from('subjects').update({ sort_order: other.sort_order }).eq('id', s.id);
    const b = await supabase.from('subjects').update({ sort_order: s.sort_order }).eq('id', other.id);
    if (a.error || b.error) return notify((a.error || b.error).message);
    reload();
  }

  if (!mine.length) return <div className="empty">No classes in your section.</div>;
  return (
    <>
      <select className="select-big" value={classId} onChange={(e) => setClassId(e.target.value)} aria-label="Class">
        {mine.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <p className="hello">These subjects appear for teachers to score and print on the result sheets in this order. Subjects with no marks are left off a child's result.</p>
      <div className="card">
        {list.map((s, i) => (
          <div key={s.id} className="row" style={{ cursor: 'default', minHeight: 52 }}>
            <div className="main"><div className="name" style={{ fontSize: 15 }}>{s.name}</div></div>
            <button className="link" disabled={i === 0} onClick={() => move(s, -1)} aria-label="Move up">▲</button>
            <button className="link" disabled={i === list.length - 1} onClick={() => move(s, 1)} aria-label="Move down">▼</button>
            <button className="link danger" onClick={() => remove(s)}>Remove</button>
          </div>
        ))}
      </div>
      <label className="field"><span>Add a subject to {cls?.name}</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. FRENCH" /></label>
      <button className="btn btn-primary" onClick={add}>Add subject</button>
    </>
  );
}
