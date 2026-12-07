import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitMessage } from '../src/core/splitMessage.js';
import { RateLimiter } from '../src/core/rateLimiter.js';

test('splitMessage keeps chunks under the limit', () => {
  const text = 'word '.repeat(3000);
  const chunks = splitMessage(text, 4096);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((c) => c.length <= 4096));
  assert.deepEqual(splitMessage('short', 4096), ['short']);
  assert.ok(splitMessage('x'.repeat(10000), 4096).every((c) => c.length <= 4096));
});

test('RateLimiter allows again after the window passes', () => {
  let t = 0;
  const rl = new RateLimiter([{ windowMs: 1000, max: 2 }], () => t);
  assert.ok(rl.take('a').ok);
  assert.ok(rl.take('a').ok);
  assert.equal(rl.take('a').ok, false);
  assert.ok(rl.take('b').ok, 'separate per user');
  t = 1001;
  assert.ok(rl.take('a').ok);
});
