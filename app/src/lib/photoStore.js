import { supabase } from '../supabase.js';
import { loadBitmap, normaliseOriginal, passportBox, renderCrop } from './photo.js';

/** Upload the passport crop (and optionally the original) and link it to the child. */
export async function savePhoto(studentId, bitmap, box, { keepOriginal = true, blue = true } = {}) {
  const base = `students/${studentId}`;
  const store = supabase.storage.from('photos');
  const passport = await renderCrop(bitmap, box, { blue });
  const patch = { photo_path: `${base}/passport.jpg` };
  if (keepOriginal) {
    const original = await normaliseOriginal(bitmap);
    const r = await store.upload(`${base}/original.jpg`, original, { upsert: true, contentType: 'image/jpeg' });
    if (r.error) throw r.error;
    patch.photo_original_path = `${base}/original.jpg`;
  }
  const r2 = await store.upload(`${base}/passport.jpg`, passport, { upsert: true, contentType: 'image/jpeg' });
  if (r2.error) throw r2.error;
  const { error } = await supabase.from('students').update(patch).eq('id', studentId);
  if (error) throw error;
}

/** Re-make the passport photo from the stored original (used after a Drive import). */
export async function remakeFromOriginal(studentId, originalPath, { blue = true } = {}) {
  const { data, error } = await supabase.storage.from('photos').download(originalPath);
  if (error) throw error;
  const bmp = await loadBitmap(data);
  await savePhoto(studentId, bmp, passportBox(bmp.width, bmp.height), { keepOriginal: false, blue });
}
