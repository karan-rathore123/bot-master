import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBotCore } from '../src/core/botCore.js';
import { createMemoryStore } from '../src/store/memoryStore.js';
import { createGeminiClient } from '../src/core/gemini.js';
import { createWikipediaClient } from '../src/core/wikipedia.js';
import { testConfig, user } from './helpers.js';

const quiet = { error() {}, log() {} };
const page = { title: 'Taj Mahal', extract: 'The Taj Mahal is a mausoleum in Agra.', pageUrl: 'https://en.wikipedia.org/wiki/Taj_Mahal', imageUrl: 'https://upload.wikimedia.org/taj.jpg' };

function makeCore({ find, lookup = async () => page, download = async () => ({ buffer: Buffer.from('jpg'), mimeType: 'image/jpeg' }) }) {
  return createBotCore({
    store: createMemoryStore(),
    gemini: { find },
    wikipedia: { lookup, downloadImage: download },
    config: testConfig,
    logger: quiet,
  });
}

test('/find returns the web answer with a Wikipedia photo', async () => {
  const core = makeCore({ find: async () => ({ text: 'The Taj Mahal is a white marble tomb in Agra, India.', sources: [{ title: 'britannica.com', uri: 'u1' }, { title: 'wikipedia.org', uri: 'u2' }] }) });
  const [reply] = await core.find(user, 'taj mahal');
  assert.equal(reply.type, 'image');
  assert.equal(reply.buffer.toString(), 'jpg');
  assert.match(reply.caption, /white marble tomb/);
  assert.match(reply.caption, /Sources: britannica.com, wikipedia.org/);
  assert.match(reply.caption, /Photo: Wikipedia, Taj Mahal/);
});

test('/find long answers go in a separate text message', async () => {
  const core = makeCore({ find: async () => ({ text: 'word '.repeat(300), sources: [] }) });
  const replies = await core.find(user, 'taj mahal');
  assert.equal(replies[0].type, 'image');
  assert.equal(replies[0].caption, 'Taj Mahal');
  assert.equal(replies[1].type, 'text');
});

test('/find falls back to Wikipedia text when the AI search fails', async () => {
  const core = makeCore({ find: async () => { const e = new Error('quota'); e.status = 429; throw e; } });
  const [reply] = await core.find(user, 'taj mahal');
  assert.match(reply.caption, /mausoleum in Agra/);
  assert.match(reply.caption, /Source: Wikipedia/);
});

test('/find without a photo still answers, and needs a query', async () => {
  const core = makeCore({ find: async () => ({ text: 'Answer.', sources: [] }), lookup: async () => null });
  assert.deepEqual(await core.find(user, 'x'), [{ type: 'text', text: 'Answer.' }]);
  assert.match((await core.find(user, ''))[0].text, /What should I look up/);
});

test('/find counts only successful searches', async () => {
  const core = makeCore({ find: async () => ({ text: '', sources: [] }), lookup: async () => null });
  for (let i = 0; i < 5; i += 1) assert.match((await core.find(user, 'zzzz'))[0].text, /couldn't find/);
});

test('gemini client skips models without quota and remembers the one that works', async () => {
  const tried = [];
  const ai = { models: { async generateContent({ model, config }) {
    tried.push(model);
    assert.ok(config.abortSignal, 'every call has a timeout');
    if (model !== 'good-model') { const e = new Error('Quota exceeded, limit: 0'); e.status = model === 'missing' ? 404 : 429; throw e; }
    return { text: 'hello' };
  } } };
  const g = createGeminiClient({ chatModel: 'no-quota', fallbackModels: ['missing', 'good-model'], ai, logger: quiet });
  assert.equal((await g.chat({ history: [], message: 'hi' })).text, 'hello');
  assert.deepEqual(tried, ['no-quota', 'missing', 'good-model']);
  await g.chat({ history: [], message: 'again' });
  assert.equal(tried.at(-1), 'good-model');
  assert.equal(tried.length, 4, 'goes straight to the working model next time');
});

test('gemini client does not switch models on other errors', async () => {
  const tried = [];
  const ai = { models: { async generateContent({ model }) { tried.push(model); const e = new Error('bad'); e.status = 400; throw e; } } };
  const g = createGeminiClient({ chatModel: 'a', fallbackModels: ['b'], ai, logger: quiet });
  await assert.rejects(g.chat({ history: [], message: 'hi' }));
  assert.deepEqual(tried, ['a']);
});

test('gemini find uses Google Search and returns sources', async () => {
  let seenConfig;
  const ai = { models: { async generateContent({ config }) {
    seenConfig = config;
    return { text: 'Answer', candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: 'https://x', title: 'x.com' } }, { web: { uri: 'https://y', title: 'x.com' } }] } }] };
  } } };
  const g = createGeminiClient({ chatModel: 'm', fallbackModels: [], ai, logger: quiet });
  const out = await g.find({ query: 'taj mahal' });
  assert.deepEqual(seenConfig.tools, [{ googleSearch: {} }]);
  assert.deepEqual(out, { text: 'Answer', sources: [{ title: 'x.com', uri: 'https://x' }] });
});

test('wikipedia client parses search results and downloads images', async () => {
  const urls = [];
  const fetchImpl = async (url, opts) => {
    urls.push(url);
    assert.match(opts.headers['User-Agent'], /BotMaster/);
    if (url.includes('api.php')) {
      return { ok: true, json: async () => ({ query: { pages: [{ title: 'Taj Mahal', extract: 'A tomb.', fullurl: 'https://en.wikipedia.org/wiki/Taj_Mahal', thumbnail: { source: 'https://upload.wikimedia.org/t.jpg' } }] } }) };
    }
    return { ok: true, headers: new Headers({ 'content-type': 'image/jpeg' }), arrayBuffer: async () => new TextEncoder().encode('img').buffer };
  };
  const w = createWikipediaClient({ fetchImpl });
  const p = await w.lookup('taj mahal');
  assert.deepEqual(p, { title: 'Taj Mahal', extract: 'A tomb.', pageUrl: 'https://en.wikipedia.org/wiki/Taj_Mahal', imageUrl: 'https://upload.wikimedia.org/t.jpg' });
  assert.match(urls[0], /gsrsearch=taj\+mahal/);
  const img = await w.downloadImage(p.imageUrl);
  assert.equal(img.buffer.toString(), 'img');

  const empty = createWikipediaClient({ fetchImpl: async () => ({ ok: true, json: async () => ({}) }) });
  assert.equal(await empty.lookup('nothing'), null);
});
