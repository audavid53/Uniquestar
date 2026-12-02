// Match photo file names to children, tolerating spelling slips, word order,
// extra names and camera junk ("IMG", "WA0012", "copy"...).

const NOISE = new Set(['img', 'image', 'photo', 'pic', 'picture', 'jpeg', 'jpg', 'png', 'heic', 'webp', 'copy', 'passport', 'wa', 'whatsapp', 'edited', 'final', 'new']);

export function tokens(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/, '')
    .split(/[^a-z]+/)
    .filter((t) => t.length >= 2 && !NOISE.has(t));
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
}

/** 1 = same word, 0.8 = one letter off (long words), 0.7 = shared start, else 0. */
export function wordScore(a, b) {
  if (a === b) return 1;
  if (a.length >= 4 && b.length >= 4 && editDistance(a, b) <= 1) return 0.8;
  if (a.length >= 5 && b.length >= 5 && editDistance(a, b) <= 2) return 0.6;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return 0.7;
  return 0;
}

function childWords(s) {
  const surname = tokens(s.surname);
  const given = tokens(`${s.first_name || ''} ${s.other_names || ''}`);
  const extra = [...tokens(s.drive_file_name), ...tokens(s.family?.surname)];
  return { surname, given, all: [...new Set([...surname, ...given, ...extra])] };
}

/** How well a file name fits a child; surnameHit says the family name was found. */
export function scoreMatch(fileName, child) {
  const ft = tokens(fileName);
  const cw = childWords(child);
  let score = 0; let surnameHit = false; let hits = 0;
  for (const t of ft) {
    const best = Math.max(0, ...cw.all.map((w) => wordScore(t, w)));
    if (best > 0) { score += best; hits += 1; }
    if (cw.surname.some((w) => wordScore(t, w) >= 0.8)) surnameHit = true;
  }
  return { score, surnameHit, hits };
}

/**
 * Pair files with children. Returns [{ file, child|null, score, names }]:
 * best pairs first, each child used once; ties are left for a person to pick.
 * `names` suggests first/other names from the file when the child has none yet.
 */
export function matchFiles(files, children) {
  const pairs = [];
  files.forEach((file, fi) => {
    children.forEach((child, ci) => {
      const m = scoreMatch(file.name, child);
      const named = !!child.first_name;
      // a named child needs the surname plus another word, or two strong words;
      // an unnamed child (surname only so far) matches on the surname
      const ok = named ? (m.surnameHit && m.hits >= 2) || m.score >= 1.8 : m.surnameHit;
      if (ok) pairs.push({ fi, ci, score: m.score + (m.surnameHit ? 0.5 : 0) });
    });
  });
  pairs.sort((a, b) => b.score - a.score);
  const fileTaken = new Map(); const childTaken = new Set(); const tie = new Set();
  for (const p of pairs) {
    if (fileTaken.has(p.fi)) continue;
    if (childTaken.has(p.ci)) continue;
    const rivals = pairs.filter((q) => q.fi === p.fi && q.ci !== p.ci && !childTaken.has(q.ci) && q.score === p.score);
    if (rivals.length) { tie.add(p.fi); fileTaken.set(p.fi, null); continue; }
    fileTaken.set(p.fi, p.ci); childTaken.add(p.ci);
  }
  return files.map((file, fi) => {
    const ci = fileTaken.get(fi);
    const child = ci === undefined || ci === null ? null : children[ci];
    return { file, child, tie: tie.has(fi), names: child ? suggestNames(file.name, child) : null };
  });
}

const title = (w) => w.charAt(0).toUpperCase() + w.slice(1);

/** For a child with no first name yet: take the other words from the file name. */
export function suggestNames(fileName, child) {
  if (child.first_name) return null;
  const sur = tokens(child.surname);
  const words = tokens(fileName).filter((t) => !sur.some((s) => wordScore(t, s) >= 0.8));
  if (!words.length) return null;
  return { first_name: title(words[0]), other_names: words.slice(1).map(title).join(' ') };
}
