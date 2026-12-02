// Small per-phone memory of where the teacher was (subject, open child …), so coming back
// to a class or reopening the app carries on from the same place. Never required to work.
export const remember = (key, value) => {
  try { if (value === null || value === undefined) localStorage.removeItem(`uq:at:${key}`); else localStorage.setItem(`uq:at:${key}`, value); } catch { /* private mode */ }
};
export const recall = (key) => {
  try { return localStorage.getItem(`uq:at:${key}`); } catch { return null; }
};
