import React from 'react';

/** Small row of term buttons; shown only when there is more than one term. */
export default function TermPills({ terms, value, onChange }) {
  if (terms.length < 2) return null;
  return (
    <div className="pills">
      {terms.map((t) => (
        <button key={t.id} className={`pill ${t.id === value ? 'on' : ''}`} onClick={() => onChange(t.id)}>
          {t.name}{t.is_current ? ' (now)' : ''}
        </button>
      ))}
    </div>
  );
}
