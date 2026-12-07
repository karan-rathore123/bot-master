import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadImage } from '../src/adapters/telegram/telegramAdapter.js';

const quiet = { error() {} };
const ok = () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });

test('uploads a photo as multipart with a filename', async () => {
  const seen = [];
  const method = await uploadImage({
    token: 'T', chatId: 5, buffer: Buffer.from('jpg'), mimeType: 'image/jpeg', logger: quiet,
    fetchImpl: async (url, opts) => { seen.push({ url, opts }); return ok(); },
  });
  assert.equal(method, 'sendPhoto');
  assert.equal(seen[0].url, 'https://api.telegram.org/botT/sendPhoto');
  const file = seen[0].opts.body.get('photo');
  assert.equal(file.name, 'image.jpg');
  assert.equal(Buffer.from(await file.arrayBuffer()).toString(), 'jpg');
  assert.equal(seen[0].opts.body.get('chat_id'), '5');
});

test('retries after a dropped connection, then falls back to sending a file', async () => {
  const urls = [];
  const logs = [];
  const method = await uploadImage({
    token: 'SECRET', chatId: 5, buffer: Buffer.from('x'), mimeType: 'image/jpeg',
    logger: { error: (...a) => logs.push(a.join(' ')) },
    fetchImpl: async (url) => {
      urls.push(url.split('/').pop());
      if (url.endsWith('sendPhoto')) throw new Error('socket hang up');
      return ok();
    },
  });
  assert.deepEqual(urls, ['sendPhoto', 'sendPhoto', 'sendDocument']);
  assert.equal(method, 'sendDocument');
  assert.ok(logs.every((l) => !l.includes('SECRET')), 'token is never logged');
});

test('a rejected photo goes straight to sending a file, and total failure throws', async () => {
  const urls = [];
  await assert.rejects(uploadImage({
    token: 'T', chatId: 5, buffer: Buffer.from('x'), mimeType: 'image/jpeg', logger: quiet,
    fetchImpl: async (url) => {
      urls.push(url.split('/').pop());
      return { ok: false, status: 400, json: async () => ({ ok: false, description: 'IMAGE_PROCESS_FAILED' }) };
    },
  }), /IMAGE_PROCESS_FAILED/);
  assert.deepEqual(urls, ['sendPhoto', 'sendDocument']);
});
