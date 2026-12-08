import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDiscordAccess } from '../src/adapters/discord/discordAdapter.js';
import { createTelegramAdapter } from '../src/adapters/telegram/telegramAdapter.js';
import { createScheduler } from '../src/core/scheduler.js';
import { createMemoryStore } from '../src/store/memoryStore.js';

const reply = (status, body, headers = {}) => ({
  ok: status < 300, status, text: async () => body, headers: { get: (k) => headers[k.toLowerCase()] ?? null },
});

test('Discord check passes when the API answers', async () => {
  await checkDiscordAccess('T', { fetchImpl: async () => reply(200, '{}') });
});

test('Discord check explains a Cloudflare block of the host network', async () => {
  await assert.rejects(
    checkDiscordAccess('T', { fetchImpl: async () => reply(429, '<!DOCTYPE html>Access denied', { 'retry-after': '1800' }) }),
    /blocked this server's network address.*1800 seconds/s,
  );
});

test('Discord check explains a bad token and a normal rate limit', async () => {
  await assert.rejects(checkDiscordAccess('T', { fetchImpl: async () => reply(401, '{}') }), /DISCORD_TOKEN/);
  await assert.rejects(checkDiscordAccess('T', { fetchImpl: async () => reply(429, '{"retry_after":5}') }), /refusing connections from this server/);
});

test('Telegram polling restarts after a 409 conflict', async () => {
  const logs = [];
  const adapter = createTelegramAdapter({ token: 'SECRET', core: {}, retryDelayMs: 5, logger: { error: (...a) => logs.push(a.join(' ')) } });
  adapter.bot.telegram.getMe = async () => ({ username: 'pingbot' });
  adapter.bot.telegram.setMyCommands = async () => true;
  let calls = 0;
  let resolveSecond;
  const second = new Promise((r) => { resolveSecond = r; });
  adapter.bot.launch = () => {
    calls += 1;
    if (calls === 1) return Promise.reject(Object.assign(new Error('409: Conflict: terminated by other getUpdates request SECRET'), { response: { error_code: 409 } }));
    resolveSecond();
    return new Promise(() => {});
  };
  adapter.bot.stop = () => {};
  await adapter.launch();
  await second;
  assert.equal(calls, 2);
  assert.match(logs[0], /Another copy of the bot/);
  assert.ok(!logs[0].includes('SECRET'));
  adapter.stop('test');
});

test('reminders for an app that is not connected wait instead of failing', async () => {
  const store = createMemoryStore();
  await store.reminders.create({ userKey: 'discord:1', platform: 'discord', chatId: '1', text: 'x', remindAt: new Date('2026-12-08T10:00:00Z') });
  const scheduler = createScheduler({ store, senders: {}, logger: { error() {} }, now: () => new Date('2026-12-08T10:01:00Z') });
  await scheduler.tick();
  const [r] = await store.reminders.listPending('discord:1');
  assert.equal(r.status, 'pending');
  assert.equal(r.attempts, 0);
});

test('Discord 429 errors carry the wait so the bot can retry', async () => {
  await assert.rejects(checkDiscordAccess('T', { fetchImpl: async () => reply(429, '{"message":"You are being rate limited.","retry_after":1065.2,"global":true}') }), (err) => {
    assert.equal(err.retryAfterMs, 1066000);
    assert.match(err.message, /You are being rate limited/);
    return true;
  });
});

test('each copy of the bot only takes reminders for its own apps', async () => {
  const store = createMemoryStore();
  const at = new Date('2026-12-08T10:00:00Z');
  await store.reminders.create({ userKey: 'discord:1', platform: 'discord', chatId: '1', text: 'd', remindAt: at });
  await store.reminders.create({ userKey: 'telegram:2', platform: 'telegram', chatId: '2', text: 't', remindAt: at });
  const sent = [];
  const scheduler = createScheduler({ store, senders: { telegram: async (id, text) => sent.push(text) }, logger: { error() {} }, now: () => new Date('2026-12-08T10:01:00Z') });
  await scheduler.tick();
  assert.deepEqual(sent, ['⏰ Reminder: t']);
  assert.equal((await store.reminders.listPending('discord:1')).length, 1, 'discord reminder left for the Discord copy');
});
