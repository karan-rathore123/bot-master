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
