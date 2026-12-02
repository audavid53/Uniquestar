import test from 'node:test';
import assert from 'node:assert/strict';
import { foregroundMask, alphaFromMask } from './background.js';

function portrait(w, h, personValue) {
  // person = centred blob; background elsewhere
  const m = new Float32Array(w * h).fill(1 - personValue);
  for (let y = Math.floor(h * 0.3); y < h; y++) for (let x = Math.floor(w * 0.3); x < Math.ceil(w * 0.7); x++) m[y * w + x] = personValue;
  return m;
}

test('mask orientation: centre is treated as the child either way round', () => {
  const w = 40; const h = 50;
  const a = foregroundMask(portrait(w, h, 0.9), w, h);
  const b = foregroundMask(portrait(w, h, 0.1), w, h); // model reports background probability
  const centre = (h * 0.6 | 0) * w + (w / 2);
  assert.ok(a[centre] > 0.8 && a[0] < 0.2);
  assert.ok(b[centre] > 0.8 && b[0] < 0.2);
});

test('alpha is 0 on background, 1 on the child, soft at the edge', () => {
  const w = 40; const h = 50;
  const alpha = alphaFromMask(foregroundMask(portrait(w, h, 1), w, h), w, h);
  assert.equal(alpha[0], 0);
  assert.equal(alpha[(40 * w) + 20], 1);
  const edge = alpha[(40 * w) + Math.floor(w * 0.3)];
  assert.ok(edge > 0 && edge < 1);
});
