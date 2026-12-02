import React, { useState } from 'react';
import { supabase } from '../supabase.js';

export default function Pending({ profile, links, classes, onRefresh }) {
  const [classId, setClassId] = useState('');
  const [msg, setMsg] = useState('');
  const requested = links.map((l) => classes.find((c) => c.id === l.class_id)?.name).filter(Boolean);

  async function request() {
    if (!classId) return;
    const { error } = await supabase.from('teacher_classes').insert({ teacher_id: profile.id, class_id: classId });
    setMsg(error ? error.message : 'Request sent.');
    onRefresh();
  }

  return (
    <div className="screen">
      <div className="auth">
        <h2>Awaiting approval</h2>
        <p className="hint">
          Welcome{profile?.full_name ? `, ${profile.full_name}` : ''}. The school admin needs to approve your class
          before you can see parents and children.
        </p>
        {requested.length > 0 && <p className="hint">Requested: <b>{requested.join(', ')}</b></p>}
        <label className="field" style={{ marginTop: 24 }}><span>Request another class</span>
          <select value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">Choose class…</option>
            {classes.filter((c) => !links.some((l) => l.class_id === c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        {msg && <p className="success">{msg}</p>}
        <button className="btn btn-ghost" onClick={request} disabled={!classId}>Request class</button>
        <div className="spacer" />
        <button className="btn btn-primary" onClick={onRefresh}>Check again</button>
        <div className="hint"><button onClick={() => supabase.auth.signOut()}>Sign out</button></div>
        <div className="footer-band" />
      </div>
    </div>
  );
}
