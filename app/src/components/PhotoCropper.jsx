import React, { useEffect, useRef, useState } from 'react';
import { clampBox, passportBox } from '../lib/photo.js';

/** Drag to move, slider to zoom. Calls onChange(box) in source-image pixels. */
export default function PhotoCropper({ bitmap, onChange, blue = false }) {
  const canvas = useRef(null);
  const drag = useRef(null);
  const init = passportBox(bitmap.width, bitmap.height);
  const [working, setWorking] = useState(false);
  const [view, setView] = useState({ cx: init.x + init.w / 2, cy: init.y + init.h / 2, zoom: 1 });
  const box = clampBox(bitmap.width, bitmap.height, view.cx, view.cy, view.zoom);

  useEffect(() => {
    const c = canvas.current;
    c.width = 440; c.height = 566;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bitmap, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height);
    onChange?.(box);
    if (!blue) return undefined;
    // show the blue background once the photo stops moving
    let live = true;
    const t = setTimeout(async () => {
      setWorking(true);
      try {
        const { makeBackgroundBlue } = await import('../lib/background.js');
        const tmp = document.createElement('canvas');
        tmp.width = c.width; tmp.height = c.height;
        tmp.getContext('2d').drawImage(c, 0, 0);
        await makeBackgroundBlue(tmp);
        if (live) ctx.drawImage(tmp, 0, 0);
      } catch { /* preview only; saving shows any error */ }
      if (live) setWorking(false);
    }, 350);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bitmap, box.x, box.y, box.w, box.h, blue]);

  function down(e) {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, cx: box.x + box.w / 2, cy: box.y + box.h / 2 };
  }
  function move(e) {
    if (!drag.current) return;
    const scale = box.w / e.currentTarget.clientWidth;
    setView((v) => ({
      ...v,
      cx: drag.current.cx - (e.clientX - drag.current.x) * scale,
      cy: drag.current.cy - (e.clientY - drag.current.y) * scale,
    }));
  }
  const up = () => { drag.current = null; };

  return (
    <div>
      <div className="cropper" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <canvas ref={canvas} aria-label="Passport crop preview" />
      </div>
      <label style={{ display: 'block', maxWidth: 260, margin: '0 auto' }}>
        <span className="note" style={{ display: 'block' }}>Zoom</span>
        <input type="range" min="1" max="3" step="0.05" value={view.zoom} style={{ width: '100%' }}
          onChange={(e) => setView({ ...view, cx: box.x + box.w / 2, cy: box.y + box.h / 2, zoom: Number(e.target.value) })} />
      </label>
      <p className="note">{working ? 'Making the background blue…' : 'Drag the photo so the face and shoulders fill the frame.'}</p>
    </div>
  );
}
