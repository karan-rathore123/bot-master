import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatRouter } from '../src/core/chatRouter.js';
import { createCloudflareTextClient } from '../src/core/cloudflareText.js';
import { setup, user } from './helpers.js';

const quiet = { error() {}, log() {} };
const quota = () => Object.assign(new Error('quota'), { status: 429 });

test('falls back to the next provider and skips a provider that ran out of quota', async () => {
  let t = 0;
  const calls = [];
  const router = createChatRouter({
    now: () => t,
    logger: quiet,
    providers: [
      { name: 'gemini', client: { async chat() { calls.push('gemini'); throw quota(); } } },
      { name: 'cloudflare', client: { async chat() { calls.push('cloudflare'); return { text: 'hi from llama' }; } } },
    ],
  });
  assert.deepEqual(await router.chat({}), { text: 'hi from llama', provider: 'cloudflare' });
  await router.chat({});
  assert.deepEqual(calls, ['gemini', 'cloudflare', 'cloudflare'], 'gemini skipped while cooling down');
  t = 11 * 60_000;
  await router.chat({});
  assert.deepEqual(calls.slice(3), ['gemini', 'cloudflare'], 'gemini tried again later');
});

test('find only uses providers that support it', async () => {
  const router = createChatRouter({
    logger: quiet,
    providers: [
      { name: 'gemini', client: { async find() { return { text: 'found', sources: [] }; } } },
      { name: 'cloudflare', client: { async chat() { return { text: 'x' }; } } },
    ],
  });
  assert.equal((await router.find({})).text, 'found');
});

test('marks the error when every provider fails', async () => {
  const router = createChatRouter({ logger: quiet, providers: [{ name: 'a', client: { async chat() { throw quota(); } } }] });
  await assert.rejects(router.chat({}), (err) => err.allProvidersFailed === true);
});

test('when chat is unavailable everywhere, users are told to use a command', async () => {
  const { core } = setup({ gemini: { async chat() { throw Object.assign(quota(), { allProvidersFailed: true }); } } });
  const [reply] = await core.chat(user, '3 lions');
  assert.match(reply.text, /Please use a command/);
  assert.match(reply.text, /\/find/);
  assert.match(reply.text, /\/create_image/);
});

test('cloudflare text client sends chat messages and reads the response', async () => {
  let sent;
  const client = createCloudflareTextClient({
    accountId: 'acc', apiToken: 'tok', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    fetchImpl: async (url, opts) => { sent = { url, body: JSON.parse(opts.body), auth: opts.headers.Authorization }; return { ok: true, status: 200, json: async () => ({ success: true, result: { response: ' Hello! ' } }) }; },
  });
  const out = await client.chat({ systemInstruction: 'be nice', history: [{ role: 'user', text: 'a' }, { role: 'model', text: 'b' }], message: 'c' });
  assert.equal(out.text, 'Hello!');
  assert.equal(sent.url, 'https://api.cloudflare.com/client/v4/accounts/acc/ai/run/@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  assert.equal(sent.auth, 'Bearer tok');
  assert.deepEqual(sent.body.messages, [
    { role: 'system', content: 'be nice' },
    { role: 'user', content: 'a' },
    { role: 'assistant', content: 'b' },
    { role: 'user', content: 'c' },
  ]);
});

test('cloudflare text client reports errors with status', async () => {
  const client = createCloudflareTextClient({
    accountId: 'a', apiToken: 't', model: 'm',
    fetchImpl: async () => ({ ok: false, status: 429, statusText: 'x', json: async () => ({ success: false, errors: [{ code: 4006, message: 'daily free allocation used' }] }) }),
  });
  await assert.rejects(client.chat({ history: [], message: 'x' }), (e) => e.status === 429 && /daily free/.test(e.message));
});
