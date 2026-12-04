// The simple text format for letters on the school letterhead:
//   a blank line starts a new paragraph
//   **bold** inside any line
//   "- " or "• " starts a bullet point, "1. " a numbered point
//   "| a | b |" rows make a table (the first row is the heading)
// parseLetter() turns the text into blocks used by both the screen preview and the PDF.

/** "Dear **Parent**," -> [{ text: 'Dear ' }, { text: 'Parent', bold: true }, { text: ',' }] */
export function inline(text) {
  const out = [];
  const re = /\*\*([^*]+)\*\*/g;
  let at = 0; let m;
  while ((m = re.exec(text))) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: m[1], bold: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out.length ? out : [{ text: '' }];
}

export function parseLetter(body) {
  const blocks = [];
  let para = [];
  const flush = () => { if (para.length) { blocks.push({ type: 'p', lines: para.map(inline) }); para = []; } };
  const lines = String(body || '').replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) { flush(); continue; }
    let m;
    if ((m = line.match(/^[-•*]\s+(.*)$/)) && !line.startsWith('**')) {
      flush();
      const last = blocks[blocks.length - 1];
      if (last?.type === 'ul') last.items.push(inline(m[1])); else blocks.push({ type: 'ul', items: [inline(m[1])] });
    } else if ((m = line.match(/^(\d+)[.)]\s+(.*)$/))) {
      flush();
      const last = blocks[blocks.length - 1];
      if (last?.type === 'ol') last.items.push(inline(m[2])); else blocks.push({ type: 'ol', items: [inline(m[2])] });
    } else if (line.startsWith('|')) {
      flush();
      const cells = line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue; // markdown separator row
      const last = blocks[blocks.length - 1];
      if (last?.type === 'table') last.rows.push(cells.map(inline)); else blocks.push({ type: 'table', rows: [cells.map(inline)] });
    } else {
      para.push(line);
    }
  }
  flush();
  return blocks;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const runsHtml = (runs) => runs.map((r) => (r.bold ? `<b>${esc(r.text)}</b>` : esc(r.text))).join('');

/** HTML for the on-screen preview. */
export function letterHtml(blocks) {
  return blocks.map((b) => {
    if (b.type === 'p') return `<p>${b.lines.map(runsHtml).join('<br>')}</p>`;
    if (b.type === 'ul' || b.type === 'ol') return `<${b.type}>${b.items.map((it) => `<li>${runsHtml(it)}</li>`).join('')}</${b.type}>`;
    const [head, ...rest] = b.rows;
    return `<table><thead><tr>${head.map((c) => `<th>${runsHtml(c)}</th>`).join('')}</tr></thead><tbody>${
      rest.map((r) => `<tr>${r.map((c) => `<td>${runsHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }).join('');
}
