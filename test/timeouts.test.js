import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createBotCore } from '../src/core/botCore.js';
import { createMemoryStore } from '../src/store/memoryStore.js';
import { createTelegramAdapter } from '../src/adapters/telegram/telegramAdapter.js';
import { testConfig, user } from './helpers.js';

const never = () => new Promise(() => {});
const quiet = { error() {}, log() {} };

test('a hanging AI call times out with a friendly message', async () => {
  const core = createBotCore({
    store: createMemoryStore(),
    gemini: { chat: never, generateImage: never },
    config: testConfig,
    logger: quiet,
    aiTimeoutMs: 50,
  });
  assert.match((await core.chat(user, 'hi'))[0].text, /took too long/);
  assert.match((await core.createImage(user, 'cat'))[0].text, /took too long/);
});

test('one slow message does not block the next one', async () => {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls.push([req.url.split('/').pop(), body]);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, result: true }));
    });
  });
  await new Promise((r) => server.listen(0, r));

  let finishChat;
  const core = {
    help: () => [{ type: 'text', text: 'help text' }],
    chat: () => new Promise((r) => { finishChat = () => r([{ type: 'text', text: 'late' }]); }),
  };
  const adapter = createTelegramAdapter({
    token: '1:x', core, logger: quiet,
    telegramOptions: { apiRoot: `http://127.0.0.1:${server.address().port}` },
  });
  adapter.bot.botInfo = { id: 1, username: 'testbot', is_bot: true };

  const msg = (id, text) => ({
    update_id: id,
    message: { message_id: id, date: 0, text, chat: { id: 5, type: 'private' }, from: { id: 5, is_bot: false, first_name: 'K' },
      entities: text.startsWith('/') ? [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] : undefined },
  });

  await adapter.bot.handleUpdate(msg(1, 'hello')); // returns at once even though chat is stuck
  await adapter.bot.handleUpdate(msg(2, '/help'));
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(calls.some(([m, b]) => m === 'sendMessage' && b.includes('help text')), '/help answered while chat is stuck');

  finishChat();
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(calls.some(([m, b]) => m === 'sendMessage' && b.includes('late')));
  server.close();
});
