// Fill the school's Word result sheet (prepared by scripts/prepare_templates.py).
import JSZip from 'jszip';

const cache = {};
async function loadTemplate(key) {
  if (!cache[key]) {
    cache[key] = fetch(`${import.meta.env.BASE_URL}templates/${key}.docx`).then((r) => {
      if (!r.ok) throw new Error(`Template ${key} not found`);
      return r.arrayBuffer();
    });
  }
  return cache[key];
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Clone the prototype subject row once per subject. */
export function fillSubjectRows(xml, rows) {
  const at = xml.indexOf('{{subject}}');
  if (at < 0) return xml;
  const start = Math.max(xml.lastIndexOf('<w:tr>', at), xml.lastIndexOf('<w:tr ', at));
  const end = xml.indexOf('</w:tr>', at) + '</w:tr>'.length;
  const proto = xml.slice(start, end);
  const filled = rows.map((r) => proto.replace(/\{\{(\w+)\}\}/g, (_, k) => esc(r[k]))).join('');
  return xml.slice(0, start) + filled + xml.slice(end);
}

export function fillFields(xml, fields) {
  return xml.replace(/\{\{(\w+)\}\}/g, (_, k) => esc(fields[k]));
}

/**
 * @param templateKey 'pre_nursery' | 'nursery' | 'jss' | 'ss'
 * @param fields      header/performance/trait/comment values
 * @param rows        [{subject, ca1, ca2, ca, exam, total, grade, pos, remark}]
 * @param photo       passport JPEG (Blob/ArrayBuffer) or null
 */
export async function buildResultDocx({ templateKey, fields, rows, photo }) {
  const zip = await JSZip.loadAsync(await loadTemplate(templateKey));
  let xml = await zip.file('word/document.xml').async('string');
  xml = fillFields(fillSubjectRows(xml, rows), fields);
  zip.file('word/document.xml', xml);
  if (photo) zip.file('word/media/passport.jpeg', photo);
  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

export async function zipFiles(files) {
  const zip = new JSZip();
  for (const f of files) zip.file(f.name, f.blob);
  return zip.generateAsync({ type: 'blob' });
}

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
