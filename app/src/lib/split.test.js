import test from 'node:test';
import assert from 'node:assert/strict';
import { splitOf, splitProblem } from './split.js';

test('the rest of the payment is school fees', () => {
  const s = splitOf('88000', [{ purpose: 'uniform', amount: '20000', description: '' }]);
  assert.equal(s.fees, 68000);
  assert.deepEqual(s.items.map((i) => i.amount), [20000]);
  assert.equal(splitProblem(s), null);
});

test('a number typed in the note box is the amount', () => {
  const s = splitOf(88000, [{ purpose: 'uniform', amount: '', description: '20000' }]);
  assert.equal(s.fees, 68000);
  assert.equal(s.items[0].amount, 20000);
  assert.equal(s.items[0].description, '');
  assert.equal(splitOf(88000, [{ purpose: 'lesson', amount: '', description: '₦20,000' }]).fees, 68000);
});

test('a part without an amount stops the save', () => {
  const s = splitOf(88000, [{ purpose: 'uniform', amount: '', description: 'two sets' }]);
  assert.equal(s.fees, 88000);
  assert.deepEqual(s.missing, ['Uniform']);
  assert.match(splitProblem(s), /amount for uniform/);
});

test('parts larger than the payment, and "other" without a reason, are refused', () => {
  assert.match(splitProblem(splitOf(10000, [{ purpose: 'books', amount: '20000' }])), /more than/);
  assert.match(splitProblem(splitOf(10000, [{ purpose: 'other', amount: '2000' }])), /other/);
});
