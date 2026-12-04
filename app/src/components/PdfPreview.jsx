import React, { useEffect, useRef, useState } from 'react';

let lib;
/** pdf.js, loaded only when a preview is opened (the legacy build works on older phones). */
function pdfjs() {
  lib ||= Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')])
    .then(([m, w]) => { m.GlobalWorkerOptions.workerSrc = w.default; return m; });
  return lib;
}

/**
 * A PDF shown as pictures of its pages, so it can be checked on a phone before it is downloaded
 * (phone browsers do not show a PDF inside a page).
 * @param blob     the PDF, or null while it is being made
 * @param actions  buttons under the pages, e.g. Download
 */
export default function PdfPreview({ title, blob, busy, onClose, actions }) {
  const box = useRef(null);
  const [pages, setPages] = useState(0);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!blob) return undefined;
    let cancelled = false;
    let doc;
    (async () => {
      try {
        const pdf = await pdfjs();
        doc = await pdf.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
        if (cancelled) return;
        setPages(doc.numPages);
        const el = box.current;
        if (!el) return;
        el.replaceChildren();
        const width = Math.min(el.clientWidth || 600, 900);
        for (let n = 1; n <= doc.numPages && !cancelled; n += 1) {
          const page = await doc.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
          const view = page.getViewport({ scale: (width / base.width) * ratio });
          const canvas = document.createElement('canvas');
          canvas.setAttribute('aria-label', `Page ${n}`);
          el.appendChild(canvas);
          canvas.width = view.width;
          canvas.height = view.height;
          await page.render({ canvasContext: canvas.getContext('2d'), viewport: view }).promise;
        }
      } catch (e) { if (!cancelled) setErr(`Could not show the preview: ${e.message}`); }
    })();
    return () => { cancelled = true; doc?.destroy(); };
  }, [blob]);

  return (
    <div className="sheet-bg pdf-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet wide pdf-preview" role="dialog" aria-label={title}>
        <div className="sheet-head sticky"><h3>{title}</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        {err && <div className="banner bad">{err}</div>}
        {!blob && <div className="loading">{busy || 'Preparing…'}</div>}
        <div ref={box} className="pdf-pages" />
        {blob && pages > 1 && <p className="note">{pages} pages</p>}
        {blob && actions && <div className="pdf-actions">{actions}</div>}
      </div>
    </div>
  );
}
