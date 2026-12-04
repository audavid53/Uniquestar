// Receipts that never got picked up: read the school's WhatsApp again, or add a receipt by hand.
import React, { useRef, useState } from 'react';
import { wa } from '../lib/financeData.js';
import { blobToBase64 } from '../lib/pdf.js';

/** Reads every message of the last day again: any the server missed, and any it could not read. */
export function CatchUpButton({ notify, onDone, hours = 24 }) {
  const [busy, setBusy] = useState('');
  async function run() {
    const total = { checked: 0, missed: 0, read_again: 0, failed: 0, payments: 0 };
    try {
      for (let round = 1; round <= 6; round++) {
        setBusy(round === 1 ? 'Checking WhatsApp…' : `Still reading (part ${round})…`);
        const r = await wa({ action: 'messages.catchup', hours });
        total.checked = Math.max(total.checked, r.checked || 0);
        for (const k of ['missed', 'read_again', 'failed', 'payments']) total[k] += r[k] || 0;
        if (!r.more) break;
      }
      const parts = [
        `Checked ${total.checked} message${total.checked === 1 ? '' : 's'} from the last ${hours} hours`,
        total.missed ? `${total.missed} had been missed` : 'none were missed',
        total.read_again ? `${total.read_again} read again` : '',
        total.payments ? `💰 ${total.payments} payment${total.payments === 1 ? '' : 's'} found — see Payments` : 'no new payments',
        total.failed ? `${total.failed} could not be read yet (try again in a minute)` : '',
      ].filter(Boolean);
      notify(parts.join(' · '));
      onDone?.();
    } catch (e) { notify(e.message); }
    setBusy('');
  }
  return (
    <button className="btn btn-soft" disabled={!!busy} onClick={run} title="If the server was down or a picture was not read, this finds those messages and reads them">
      {busy || `🔄 Check for missed messages (last ${hours} h)`}
    </button>
  );
}

/** A big phone photo is made smaller before sending; PDFs go as they are. */
async function shrink(file) {
  if (!file.type.startsWith('image/') || file.size < 2_500_000 || /heic|heif/.test(file.type)) return file;
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) return file;
  const scale = Math.min(1, 2000 / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob((b) => done(b || file), 'image/jpeg', 0.85));
}

/** A receipt the parent sent that never reached the app (a screenshot of it is fine). */
export function ReceiptUpload({ notify, onDone, familyId = null, className = 'btn btn-soft', label = '📎 Add a receipt (picture or PDF)' }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/|^application\/pdf$/.test(file.type)) return notify('Choose a picture or PDF of the receipt.');
    setBusy(true);
    try {
      const blob = await shrink(file);
      if (blob.size > 8_000_000) throw new Error('That file is too big (8 MB at most).');
      const r = await wa({ action: 'receipt.upload', base64: await blobToBase64(blob), mimetype: blob.type || file.type, family_id: familyId });
      notify(r.is_payment ? `Receipt read: ${r.summary} It is in the list to check.` : `Added for you to check. Gemini says: ${r.summary}`);
      onDone?.(r.claim_id);
    } catch (err) { notify(err.message); }
    setBusy(false);
  }
  return (
    <>
      <input ref={input} type="file" accept="image/*,application/pdf" hidden onChange={pick} />
      <button className={className} disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Reading the receipt…' : label}
      </button>
    </>
  );
}
