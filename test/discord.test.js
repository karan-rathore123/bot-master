import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags } from 'discord.js';
import { setup } from './helpers.js';
import { createScheduler } from '../src/core/scheduler.js';
import {
  handleInteraction, handleMessage, sendDm, commandDefinitions, toPayloads, inviteUrl, DISCORD_MAX,
} from '../src/adapters/discord/discordAdapter.js';

const now = new Date('2026-12-07T10:00:00Z');
const quiet = { error() {}, log() {} };
const discordUser = { id: '555', username: 'karan', globalName: 'Karan', bot: false };

function fakeInteraction(commandName, opts = {}, { inGuild = true } = {}) {
  const calls = [];
  return {
    calls,
    commandName,
    user: discordUser,
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    inGuild: () => inGuild,
    options: {
      getString: (n) => opts[n] ?? null,
      getInteger: (n) => opts[n] ?? null,
    },
    async deferReply(o) { this.deferred = true; calls.push(['defer', o]); },
    async editReply(p) { calls.push(['edit', p]); },
    async followUp(p) { calls.push(['followUp', p]); },
    async reply(p) { calls.push(['reply', p]); },
  };
}

function fakeMessage(content, { guildId = 'g1', mentionsBot = false, author = discordUser } = {}) {
  const calls = [];
  return {
    calls,
    content,
    guildId: guildId || null,
    author,
    mentions: { users: new Map(mentionsBot ? [['999', {}]] : []) },
    channel: {
      sendTyping: async () => calls.push(['typing']),
      send: async (p) => calls.push(['send', p]),
    },
    reply: async (p) => calls.push(['reply', p]),
  };
}

test('slash command list matches the Telegram commands', () => {
  const names = commandDefinitions().map((c) => c.name).sort();
  assert.deepEqual(names, ['create_image', 'delete', 'find', 'help', 'new', 'reminder', 'reminders']);
  for (const c of commandDefinitions()) assert.ok(c.description.length <= 100);
});

test('invite link asks for bot and slash command scopes', () => {
  const url = inviteUrl('123');
  assert.match(url, /client_id=123/);
  assert.match(url, /scope=bot\+applications\.commands/);
});

test('/reminder saves a discord reminder that is delivered by DM', async () => {
  let clock = now;
  const { core, store } = setup({ now: () => clock });
  const i = fakeInteraction('reminder', { when_and_what: 'in 10 minutes drink water' });
  await handleInteraction(i, { core, logger: quiet });

  assert.equal(i.calls[0][0], 'defer');
  assert.equal(i.calls[0][1].flags, MessageFlags.Ephemeral, 'private in servers');
  assert.match(i.calls[1][1].content, /Reminder set for .*: drink water/);

  const [saved] = await store.reminders.listPending('discord:555');
  assert.equal(saved.platform, 'discord');
  assert.equal(saved.chatId, '555');

  const sent = [];
  const senders = {
    telegram: async () => assert.fail('should not use telegram'),
    discord: async (chatId, text) => sent.push([chatId, text]),
  };
  const scheduler = createScheduler({ store, senders, now: () => clock, logger: quiet });
  clock = new Date(now.getTime() + 11 * 60_000);
  await scheduler.tick();
  assert.deepEqual(sent, [['555', '⏰ Reminder: drink water']]);
});

test('/reminders and /delete use the integer option', async () => {
  const { core } = setup({ now: () => now });
  await core.addReminder({ platform: 'discord', userId: '555', chatId: '555' }, 'in 1 hour stretch');
  const del = fakeInteraction('delete', { number: 1 }, { inGuild: false });
  await handleInteraction(del, { core, logger: quiet });
  assert.equal(del.calls[0][1].flags, undefined, 'DMs are already private');
  assert.match(del.calls[1][1].content, /Deleted reminder: stretch/);
});

test('/create_image sends the picture as an attachment, visible to everyone', async () => {
  const { core } = setup({ now: () => now });
  const i = fakeInteraction('create_image', { description: 'a cat' });
  await handleInteraction(i, { core, logger: quiet });
  assert.equal(i.calls[0][1].flags, undefined);
  const payload = i.calls[1][1];
  assert.equal(payload.files.length, 1);
  assert.equal(payload.files[0].name, 'image.png');
});

test('long replies are split into 2000 character messages', async () => {
  const long = 'word '.repeat(1000);
  const { core } = setup({ gemini: { chat: async () => ({ text: long }) } });
  const i = fakeInteraction('help');
  core.help = () => [{ type: 'text', text: long }];
  await handleInteraction(i, { core, logger: quiet });
  const parts = i.calls.filter(([k]) => k === 'edit' || k === 'followUp');
  assert.equal(parts.length, 3);
  for (const [, p] of parts) assert.ok(p.content.length <= DISCORD_MAX);
});

test('a failing command answers with an apology instead of hanging', async () => {
  const { core } = setup();
  core.find = async () => { throw new Error('boom'); };
  const i = fakeInteraction('find', { topic: 'x' });
  await handleInteraction(i, { core, logger: quiet });
  assert.match(i.calls.at(-1)[1].content, /something went wrong/);
});

test('chat: answers DMs, and in servers only when mentioned', async () => {
  const { core, calls } = setup();

  const ignored = fakeMessage('hello everyone');
  await handleMessage(ignored, { core, botUserId: '999', logger: quiet });
  assert.equal(ignored.calls.length, 0);

  const mentioned = fakeMessage('<@999> what is 2+2', { mentionsBot: true });
  await handleMessage(mentioned, { core, botUserId: '999', logger: quiet });
  assert.equal(calls.at(-1).message, 'what is 2+2');
  const reply = mentioned.calls.find(([k]) => k === 'reply')[1];
  assert.equal(reply.content, 'echo: what is 2+2');
  assert.deepEqual(reply.allowedMentions.parse, [], 'AI text never pings anyone');

  const dm = fakeMessage('hi there', { guildId: null });
  await handleMessage(dm, { core, botUserId: '999', logger: quiet });
  assert.equal(dm.calls.find(([k]) => k === 'reply')[1].content, 'echo: hi there');
});

test('chat: ignores other bots and points typed commands to the slash menu', async () => {
  const { core, calls } = setup();
  await handleMessage(fakeMessage('hi', { guildId: null, author: { id: '1', bot: true } }), { core, botUserId: '999', logger: quiet });
  const typed = fakeMessage('/find taj mahal', { guildId: null });
  await handleMessage(typed, { core, botUserId: '999', logger: quiet });
  assert.equal(calls.length, 0);
  assert.match(typed.calls[0][1].content, /slash commands/);
});

test('sendDm splits long reminders', async () => {
  const sent = [];
  await sendDm(async (id) => ({ send: async (p) => sent.push([id, p.content]) }), '555', 'x '.repeat(1500));
  assert.equal(sent.length, 2);
  assert.equal(sent[0][0], '555');
});

test('toPayloads keeps an image caption with its picture', () => {
  const [p] = toPayloads([{ type: 'image', buffer: Buffer.from('a'), mimeType: 'image/jpeg', caption: 'Taj Mahal' }]);
  assert.equal(p.content, 'Taj Mahal');
  assert.equal(p.files[0].name, 'image.jpg');
});
