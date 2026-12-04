import React, { useState } from 'react';
import { supabase } from '../supabase.js';
import { assignmentsFrom, leadTitle } from '../lib/teaching.js';

/** A teacher's own details. The name here is the one printed as TEACHER on their class's result sheets. */
export default function Profile({ ctx }) {
  const { profile, session, classes, links, notify, reload } = ctx;
  const [name, setName] = useState(profile?.full_name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [busy, setBusy] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const leads = assignmentsFrom(links, classes).filter((a) => a.full);
  const changed = name.trim().toUpperCase() !== (profile?.full_name || '') || (phone.trim() || null) !== (profile?.phone || null);

  async function save() {
    if (!name.trim()) return notify('Type your name.');
    setBusy('save');
    const { error } = await supabase.from('profiles').update({ full_name: name.trim().replace(/\s+/g, ' '), phone: phone.trim() || null }).eq('id', profile.id);
    setBusy('');
    if (error) return notify(error.message);
    notify('Saved ✓');
    reload();
  }
  async function changePassword() {
    if (pw.length < 8) return notify('Use at least 8 characters.');
    if (pw !== pw2) return notify('The two passwords are not the same.');
    setBusy('pw');
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy('');
    if (error) return notify(error.message);
    setPw(''); setPw2('');
    notify('Password changed ✓');
  }

  return (
    <>
      <div className="card pad">
        <label className="field"><span>Your name, as it should appear on result sheets</span>
          <input className="caps" value={name} onChange={(e) => setName(e.target.value.toUpperCase())} placeholder="e.g. MRS. GRACE OKAFOR" autoComplete="name" />
        </label>
        <p className="note" style={{ textAlign: 'left', marginTop: -12, marginBottom: 20 }}>
          {leads.length
            ? <>Printed as <b>TEACHER</b> on the result sheets of {leads.map((a) => `${a.cls.name} (${leadTitle(a.cls).toLowerCase()})`).join(', ')}.</>
            : 'Once you are approved as a class teacher (form teacher in JSS/SS), this name is printed on that class’s result sheets.'}
          {' '}Add Mr., Mrs., Miss or Dr. if you want it shown.
        </p>
        <label className="field"><span>Phone (WhatsApp)</span>
          <input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0803 000 0000" autoComplete="tel" />
        </label>
        <label className="field"><span>Email (used to sign in)</span><input value={session.user.email || ''} disabled /></label>
        <button className="btn btn-primary" disabled={!!busy || !changed} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
      </div>

      <div className="section-title">Change password</div>
      <div className="card pad">
        <label className="field"><span>New password</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></label>
        <label className="field"><span>New password again</span><input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></label>
        <button className="btn btn-soft" disabled={!!busy || !pw} onClick={changePassword}>{busy === 'pw' ? 'Changing…' : 'Change password'}</button>
      </div>
    </>
  );
}
