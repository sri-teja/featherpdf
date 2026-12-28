import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasSpacing, spread } from '../src/spacing.ts';

// every character is 10 wide, and "AV" is kerned 2 closer
const g = { measureText: (t: string) => ({ width: [...t].filter((c) => !/\p{M}/u.test(c)).length * 10 - (t.split('AV').length - 1) * 2 }) } as any;

test('letter spacing is added by hand when the canvas ignores it', () => {
  assert.equal(hasSpacing(g), false);
  assert.deepEqual(spread(g, 'TAX', 2), [['T', 0], ['A', 12], ['X', 24]]);
  assert.deepEqual(spread(g, 'AVA', 2), [['A', 0], ['V', 10], ['A', 22]], 'kerning is kept');
  assert.deepEqual(spread(g, 'ab', -0.5), [['a', 0], ['b', 9.5]], 'tightened text');
});

test('accents stay on their letter and joined scripts stay whole', () => {
  assert.deepEqual(spread(g, 'e\u0301a', 1), [['e\u0301', 0], ['a', 11]]);
  assert.deepEqual(spread(g, '😀a', 1), [['😀', 0], ['a', 11]]);
  for (const t of ['रवि', 'فاتورة']) assert.deepEqual(spread(g, t, 2), [[t, 0]]);
});
