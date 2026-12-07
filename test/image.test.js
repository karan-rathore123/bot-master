import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, user } from './helpers.js';
import { extractImage } from '../src/core/gemini.js';

test('create_image returns an image reply', async () => {
  const { core } = setup();
  const [reply] = await core.createImage(user, 'a cat');
  assert.equal(reply.type, 'image');
  assert.equal(reply.buffer.toString(), 'png');
});

test('create_image needs a prompt and is rate limited', async () => {
  const { core } = setup();
  assert.match((await core.createImage(user, ''))[0].text, /Describe/);
  await core.createImage(user, 'one');
  await core.createImage(user, 'two');
  assert.match((await core.createImage(user, 'three'))[0].text, /image limit/);
});

test('blocked image gives a clear message', async () => {
  const { core } = setup({ gemini: { async generateImage() { return { image: null, text: '' }; } } });
  assert.match((await core.createImage(user, 'x'))[0].text, /couldn't make that image/);
});

test('extractImage reads inline image data from a Gemini response', () => {
  const res = { candidates: [{ content: { parts: [{ text: 'Here you go' }, { inlineData: { mimeType: 'image/png', data: Buffer.from('abc').toString('base64') } }] } }] };
  const out = extractImage(res);
  assert.equal(out.image.buffer.toString(), 'abc');
  assert.equal(out.text, 'Here you go');
  assert.equal(extractImage({}).image, null);
});

test('image quota of zero tells the owner to enable billing, and the real error is logged', async () => {
  const logged = [];
  const { createBotCore } = await import('../src/core/botCore.js');
  const { createMemoryStore } = await import('../src/store/memoryStore.js');
  const { testConfig } = await import('./helpers.js');
  const err = Object.assign(new Error('{"error":{"code":429,"message":"Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-3.1-flash-image"}}'), { status: 429 });
  const core = createBotCore({
    store: createMemoryStore(),
    gemini: { async generateImage() { throw err; } },
    config: testConfig,
    logger: { error: (...a) => logged.push(a.join(' ')) },
  });
  assert.match((await core.createImage(user, 'a cat'))[0].text, /billing/);
  assert.match(logged[0], /429: .*limit: 0/);
});

test('plain 429 still says busy', async () => {
  const { friendlyGeminiError } = await import('../src/core/gemini.js');
  assert.match(friendlyGeminiError({ status: 429, message: 'Resource exhausted' }, { feature: 'image' }), /busy/);
  assert.match(friendlyGeminiError({ status: 404, message: 'not found' }), /model/);
});

test('failed images do not count toward the limit', async () => {
  let fail = true;
  const { core } = setup({ gemini: { async generateImage() {
    if (fail) { const e = new Error('boom'); e.status = 500; throw e; }
    return { image: { buffer: Buffer.from('png'), mimeType: 'image/png' }, text: '' };
  } } });
  for (let i = 0; i < 5; i += 1) await core.createImage(user, 'x');
  fail = false;
  assert.equal((await core.createImage(user, 'x'))[0].type, 'image');
  assert.equal((await core.createImage(user, 'x'))[0].type, 'image');
  assert.match((await core.createImage(user, 'x'))[0].text, /image limit/);
});
