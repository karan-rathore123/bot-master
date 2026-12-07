import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCloudflareImageClient } from '../src/core/cloudflareImages.js';

function fakeFetch(status, body, seen = []) {
  return async (url, opts) => {
    seen.push({ url, opts });
    return { ok: status >= 200 && status < 300, status, statusText: 'x', json: async () => body };
  };
}

test('calls the Workers AI REST endpoint and decodes the image', async () => {
  const seen = [];
  const client = createCloudflareImageClient({
    accountId: 'acc123',
    apiToken: 'tok',
    model: '@cf/black-forest-labs/flux-1-schnell',
    fetchImpl: fakeFetch(200, { success: true, result: { image: Buffer.from('jpg').toString('base64') } }, seen),
  });
  const out = await client.generateImage({ prompt: 'a boy on a lion' });
  assert.equal(out.image.buffer.toString(), 'jpg');
  assert.equal(out.image.mimeType, 'image/jpeg');
  assert.equal(seen[0].url, 'https://api.cloudflare.com/client/v4/accounts/acc123/ai/run/@cf/black-forest-labs/flux-1-schnell');
  assert.equal(seen[0].opts.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(seen[0].opts.body), { prompt: 'a boy on a lion', steps: 4 });
});

test('API errors carry the HTTP status for friendly messages', async () => {
  const client = createCloudflareImageClient({
    accountId: 'a', apiToken: 'bad', model: 'm',
    fetchImpl: fakeFetch(401, { success: false, errors: [{ code: 10000, message: 'Authentication error' }] }),
  });
  await assert.rejects(client.generateImage({ prompt: 'x' }), (err) => err.status === 401 && /Authentication error/.test(err.message));
});

test('missing image returns null so the bot can explain', async () => {
  const client = createCloudflareImageClient({ accountId: 'a', apiToken: 't', model: 'm', fetchImpl: fakeFetch(200, { success: true, result: {} }) });
  assert.equal((await client.generateImage({ prompt: 'x' })).image, null);
});
