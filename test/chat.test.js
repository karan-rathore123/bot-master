import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, user } from './helpers.js';

test('chat replies and remembers recent history per user', async () => {
  const { core, calls } = setup();
  assert.equal((await core.chat(user, 'hi'))[0].text, 'echo: hi');
  await core.chat(user, 'second');
  assert.deepEqual(calls[1].history, [{ role: 'user', text: 'hi' }, { role: 'model', text: 'echo: hi' }]);

  const other = { ...user, userId: '7', chatId: '7' };
  await core.chat(other, 'hello');
  assert.deepEqual(calls[2].history, [], 'other users do not see this history');
});

test('history is capped and /new clears it', async () => {
  const { core, store, calls } = setup({ now: () => new Date() });
  await core.chat(user, 'a');
  await core.chat(user, 'b');
  await core.chat(user, 'c');
  assert.equal((await store.conversations.get('telegram:42')).length, 4);
  await core.resetChat(user);
  assert.equal((await store.conversations.get('telegram:42')).length, 0);
  assert.ok(calls.length === 3);
});

test('chat rate limit kicks in', async () => {
  const { core } = setup();
  for (let i = 0; i < 3; i += 1) await core.chat(user, `m${i}`);
  const [reply] = await core.chat(user, 'too many');
  assert.match(reply.text, /wait/);
});

test('gemini errors become friendly messages and are not saved', async () => {
  const { core, store } = setup({ gemini: { async chat() { const e = new Error('quota'); e.status = 429; throw e; } } });
  const [reply] = await core.chat(user, 'hi');
  assert.match(reply.text, /quota/);
  assert.equal((await store.conversations.get('telegram:42')).length, 0);
});
