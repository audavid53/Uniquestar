// Replace a portrait's background with plain passport blue, in the browser.
// Uses Google's MediaPipe selfie segmenter (Apache-2.0); the model and its
// WebAssembly runtime are served by this app, so no photo leaves the device.

export const PASSPORT_BLUE = [63, 143, 224]; // #3f8fe0

let segmenterPromise = null;

function getSegmenter() {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const { FilesetResolver, ImageSegmenter } = await import('@mediapipe/tasks-vision');
      const base = new URL(import.meta.env.BASE_URL || './', window.location.href);
      const fileset = await FilesetResolver.forVisionTasks(new URL('mediapipe', base).href);
      return ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: new URL('models/selfie_segmenter.tflite', base).href, delegate: 'CPU' },
        runningMode: 'IMAGE',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
    })().catch((e) => { segmenterPromise = null; throw e; });
  }
  return segmenterPromise;
}

/** Start downloading the model early (e.g. when a photo screen opens). */
export function warmUp() { getSegmenter().catch(() => {}); }

/**
 * Person probability (0..1) per pixel of a w x h image.
 * `raw` is the model's mask; it is flipped if needed so that the middle of a
 * portrait (where the child is) counts as foreground and the top corners as background.
 */
export function foregroundMask(raw, w, h) {
  const avg = (x0, x1, y0, y1) => {
    let s = 0; let n = 0;
    for (let y = Math.floor(y0 * h); y < Math.ceil(y1 * h); y++) {
      for (let x = Math.floor(x0 * w); x < Math.ceil(x1 * w); x++) { s += raw[y * w + x]; n += 1; }
    }
    return n ? s / n : 0;
  };
  const centre = avg(0.35, 0.65, 0.35, 0.8);
  const corners = (avg(0, 0.12, 0, 0.15) + avg(0.88, 1, 0, 0.15)) / 2;
  return centre >= corners ? raw : raw.map((v) => 1 - v);
}

/** Soft alpha from probability, with a light blur so hair edges blend. */
export function alphaFromMask(fg, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0; let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const yy = y + dy; const xx = x + dx;
          if (yy >= 0 && yy < h && xx >= 0 && xx < w) { s += fg[yy * w + xx]; n += 1; }
        }
      }
      const p = s / n;
      const t = Math.min(1, Math.max(0, (p - 0.3) / 0.4)); // smoothstep 0.3..0.7
      out[y * w + x] = t * t * (3 - 2 * t);
    }
  }
  return out;
}

/** Paint `canvas` (in place) with the person kept and the background turned blue. */
export async function makeBackgroundBlue(canvas, rgb = PASSPORT_BLUE) {
  const seg = await getSegmenter();
  const result = seg.segment(canvas);
  const masks = result.confidenceMasks || [];
  if (!masks.length) return canvas;
  const mw = masks[0].width; const mh = masks[0].height;
  // multi-class models: mask 0 is background; single-mask models: decide by position
  const raw = masks.length > 1
    ? masks[0].getAsFloat32Array().map((v) => 1 - v)
    : foregroundMask(masks[0].getAsFloat32Array(), mw, mh);
  masks.forEach((m) => m.close?.());
  result.close?.();
  const alpha = alphaFromMask(raw, mw, mh);

  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const sx = mw / canvas.width; const sy = mh / canvas.height;
  for (let y = 0; y < canvas.height; y++) {
    const my = Math.min(mh - 1, Math.floor(y * sy));
    for (let x = 0; x < canvas.width; x++) {
      const a = alpha[my * mw + Math.min(mw - 1, Math.floor(x * sx))];
      const i = (y * canvas.width + x) * 4;
      d[i] = d[i] * a + rgb[0] * (1 - a);
      d[i + 1] = d[i + 1] * a + rgb[1] * (1 - a);
      d[i + 2] = d[i + 2] * a + rgb[2] * (1 - a);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
