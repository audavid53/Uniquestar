// Passport-size (35 x 45 mm) photo cropping in the browser.
export const OUT_W = 413; // 35mm at 300dpi
export const OUT_H = 531; // 45mm at 300dpi
export const RATIO = 35 / 45;

/** Default head-and-shoulders crop (same rule as the import-drive-photo function). */
export function passportBox(w, h) {
  let ch = Math.min(h * 0.78, w / RATIO);
  let cw = ch * RATIO;
  if (cw > w) { cw = w; ch = w / RATIO; }
  const x = Math.max(0, (w - cw) / 2);
  const y = Math.min(Math.max(0, h * 0.06), h - ch);
  return { x, y, w: cw, h: ch };
}

/** Keep a crop box the right shape and inside the image. zoom >= 1 tightens it. */
export function clampBox(imgW, imgH, cx, cy, zoom) {
  const base = passportBox(imgW, imgH);
  const h = Math.min(base.h / zoom, imgH, imgW / RATIO);
  const w = h * RATIO;
  const x = Math.min(Math.max(0, cx - w / 2), imgW - w);
  const y = Math.min(Math.max(0, cy - h / 2), imgH - h);
  return { x, y, w, h };
}

export async function loadBitmap(blob) {
  return createImageBitmap(blob, { imageOrientation: 'from-image' });
}

export async function renderCrop(bitmap, box, { blue = false } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = OUT_W;
  canvas.height = OUT_H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, OUT_W, OUT_H);
  ctx.drawImage(bitmap, box.x, box.y, box.w, box.h, 0, 0, OUT_W, OUT_H);
  if (blue) {
    const { makeBackgroundBlue } = await import('./background.js');
    await makeBackgroundBlue(canvas);
  }
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
}

/** Shrink a large original before storing it (longest side 1600px). */
export async function normaliseOriginal(bitmap) {
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
}

/** Normalise a file name so "MKINEBARI, VICTOR LEELEE.jpeg" matches the Drive name. */
export function nameKey(name) {
  return String(name || '').toLowerCase().replace(/\.(jpe?g|png|heic|webp)$/i, '').replace(/[^a-z0-9]+/g, '');
}
