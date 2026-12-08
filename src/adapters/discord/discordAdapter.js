import {
  Client,
  GatewayIntentBits,
  Partials,
  Events,
  SlashCommandBuilder,
  AttachmentBuilder,
  MessageFlags,
} from 'discord.js';
import { splitMessage } from '../../core/splitMessage.js';

export const DISCORD_MAX = 2000;

// View channels, send messages (also in threads), attach files, read message history.
export const INVITE_PERMISSIONS = '274878008320';

// Never let AI text ping @everyone, roles or people.
const NO_PINGS = { parse: [] };

export function inviteUrl(applicationId) {
  return `https://discord.com/oauth2/authorize?client_id=${applicationId}&scope=bot+applications.commands&permissions=${INVITE_PERMISSIONS}`;
}

/** The slash commands shown in Discord's "/" menu. Same commands as Telegram. */
export function commandDefinitions() {
  return [
    new SlashCommandBuilder().setName('help').setDescription('What this bot can do'),
    new SlashCommandBuilder().setName('new').setDescription('Start a fresh conversation'),
    new SlashCommandBuilder().setName('create_image').setDescription('Make a picture from a description')
      .addStringOption((o) => o.setName('description').setDescription('What should the picture show?').setRequired(true).setMaxLength(2000)),
    new SlashCommandBuilder().setName('find').setDescription('Search the web, e.g. taj mahal')
      .addStringOption((o) => o.setName('topic').setDescription('What to look up').setRequired(true).setMaxLength(500)),
    new SlashCommandBuilder().setName('reminder').setDescription('Set a reminder, e.g. tomorrow 9am pay fees')
      .addStringOption((o) => o.setName('when_and_what').setDescription('Example: tomorrow 9am pay fees').setRequired(true)),
    new SlashCommandBuilder().setName('reminders').setDescription('See your upcoming reminders'),
    new SlashCommandBuilder().setName('delete').setDescription('Delete a reminder by its number in /reminders')
      .addIntegerOption((o) => o.setName('number').setDescription('Number from /reminders').setRequired(true).setMinValue(1)),
  ].map((c) => c.toJSON());
}

// Replies to these are only shown to the person who used the command when used in a server.
const PRIVATE_IN_SERVERS = new Set(['new', 'reminder', 'reminders', 'delete']);

function toUser(discordUser) {
  // chatId is the user's own ID, so reminders are delivered as a DM wherever they were set.
  return {
    platform: 'discord',
    userId: String(discordUser.id),
    chatId: String(discordUser.id),
    name: discordUser.globalName || discordUser.username || '',
  };
}

function imageName(mimeType) {
  const sub = (mimeType || 'image/png').split('/')[1] || 'png';
  return `image.${sub === 'jpeg' ? 'jpg' : sub}`;
}

/** Turns core replies into Discord message payloads (text split to 2000 characters). */
export function toPayloads(replies) {
  const payloads = [];
  for (const r of replies) {
    if (r.type === 'image') {
      const caption = (r.caption || '').slice(0, DISCORD_MAX);
      payloads.push({
        content: caption || undefined,
        files: [new AttachmentBuilder(r.buffer, { name: imageName(r.mimeType) })],
        allowedMentions: NO_PINGS,
      });
    } else {
      for (const chunk of splitMessage(r.text, DISCORD_MAX)) {
        if (chunk) payloads.push({ content: chunk, allowedMentions: NO_PINGS });
      }
    }
  }
  return payloads;
}

/** Shows "Bot Master is typing..." until the work is done (Discord shows it for about 10 seconds per call). */
async function withTyping(channel, fn) {
  const startedAt = Date.now();
  let timer;
  const send = () => {
    if (Date.now() - startedAt > 120_000) return clearInterval(timer);
    channel?.sendTyping?.().catch(() => {});
  };
  send();
  timer = setInterval(send, 8000);
  try {
    return await fn();
  } finally {
    clearInterval(timer);
  }
}

function runCommand(core, name, user, options) {
  switch (name) {
    case 'help': return core.help();
    case 'new': return core.resetChat(user);
    case 'create_image': return core.createImage(user, options.getString('description'));
    case 'find': return core.find(user, options.getString('topic'));
    case 'reminder': return core.addReminder(user, options.getString('when_and_what'));
    case 'reminders': return core.listReminders(user);
    case 'delete': return core.deleteReminder(user, String(options.getInteger('number')));
    default: return [{ type: 'text', text: 'I don’t know that command. Use /help to see what I can do.' }];
  }
}

/** Handles one slash command. Exported for tests. */
export async function handleInteraction(interaction, { core, logger = console }) {
  if (!interaction.isChatInputCommand()) return;
  const name = interaction.commandName;
  const flags = PRIVATE_IN_SERVERS.has(name) && interaction.inGuild() ? MessageFlags.Ephemeral : undefined;

  try {
    // Discord needs an answer within 3 seconds, so show "thinking..." first.
    await interaction.deferReply({ flags });
    const replies = await runCommand(core, name, toUser(interaction.user), interaction.options);
    const payloads = toPayloads(replies);
    if (!payloads.length) payloads.push({ content: 'Done.' });
    await interaction.editReply(payloads[0]);
    for (const p of payloads.slice(1)) await interaction.followUp({ ...p, flags });
  } catch (err) {
    logger.error(`[discord] /${name} failed:`, err?.message || err);
    const msg = { content: 'Sorry, something went wrong. Please try again.' };
    try {
      if (interaction.deferred || interaction.replied) await interaction.editReply(msg);
      else await interaction.reply({ ...msg, flags: MessageFlags.Ephemeral });
    } catch { /* interaction expired; nothing more we can do */ }
  }
}

/**
 * Handles a normal message. The bot chats in DMs, and in servers only when it is mentioned
 * (a reply to the bot with the ping turned on counts as a mention). Exported for tests.
 */
export async function handleMessage(message, { core, botUserId, logger = console }) {
  if (message.author?.bot) return;
  const isDm = !message.guildId;
  if (!isDm && !message.mentions?.users?.has(botUserId)) return;

  const text = (message.content || '').replace(new RegExp(`<@!?${botUserId}>`, 'g'), '').trim();
  if (text.startsWith('/') || text.startsWith('!')) {
    await message.reply({ content: 'Use the slash commands: type / and pick one from the list, like /create_image or /find. Send /help to see them all.', allowedMentions: NO_PINGS });
    return;
  }

  try {
    const replies = await withTyping(message.channel, () => core.chat(toUser(message.author), text));
    const payloads = toPayloads(replies);
    if (!payloads.length) return;
    await message.reply({ ...payloads[0], allowedMentions: { ...NO_PINGS, repliedUser: false } });
    for (const p of payloads.slice(1)) await message.channel.send(p);
  } catch (err) {
    logger.error('[discord] chat failed:', err?.message || err);
    await message.reply({ content: 'Sorry, something went wrong. Please try again.', allowedMentions: NO_PINGS }).catch(() => {});
  }
}

/**
 * Asks Discord's API whether this server may connect before opening the gateway, so a
 * blocked network gives a clear error instead of hanging. Exported for tests.
 */
export async function checkDiscordAccess(token, { fetchImpl = globalThis.fetch, timeoutMs = 20_000 } = {}) {
  let res;
  try {
    res = await fetchImpl('https://discord.com/api/v10/gateway/bot', {
      headers: { Authorization: `Bot ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(`could not reach discord.com: ${err?.cause?.code || err?.name || ''} ${err?.message || err}`);
  }
  if (res.ok) return;
  const body = await res.text().catch(() => '');
  if (res.status === 401) throw new Error('Discord rejected DISCORD_TOKEN. Reset it in the Developer Portal (your app > Bot > Reset Token) and update it on your host.');
  if (res.status === 429) {
    let info = {};
    try { info = JSON.parse(body); } catch { /* an HTML page from Cloudflare */ }
    const seconds = Number(res.headers?.get?.('retry-after') || info.retry_after || 0);
    const wait = seconds ? ` Discord says to wait ${Math.ceil(seconds)} seconds; the bot will try again by itself then.` : '';
    const reason = info.message ? ` Discord's message: "${info.message}".` : '';
    const err = info.message || body.trim().startsWith('{')
      ? new Error(`Discord is refusing connections from this server for now (HTTP 429${info.global ? ', global' : ''}).${reason}${wait} `
        + 'On shared hosting such as Render\'s free plan this usually means another app on the same network address hit Discord\'s limits; it is not caused by your bot.')
      : new Error(`Discord has temporarily blocked this server's network address (HTTP 429 from Cloudflare).${wait} `
        + 'This happens on shared hosting addresses, such as Render\'s free plan, when another app on the same address spammed Discord. It is not caused by your bot.');
    if (seconds) err.retryAfterMs = Math.ceil(seconds) * 1000;
    throw err;
  }
  throw new Error(`Discord API answered ${res.status}: ${body.slice(0, 200)}`);
}

/** Sends a reminder as a DM. `fetchUser` is client.users.fetch. Exported for tests. */
export async function sendDm(fetchUser, userId, text) {
  const user = await fetchUser(userId);
  for (const chunk of splitMessage(text, DISCORD_MAX)) {
    await user.send({ content: chunk, allowedMentions: NO_PINGS });
  }
}

/**
 * Connects Discord to the platform-independent core.
 * Returns { client, send, launch, stop } where send(userId, text) DMs a reminder.
 */
export function createDiscordAdapter({ token, core, logger = console, readyTimeoutMs = 60_000 }) {
  // None of these are "privileged" intents, so nothing extra has to be switched on in the portal.
  // Discord still shows the bot the text of DMs and of messages that mention it.
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.DirectMessages],
    partials: [Partials.Channel], // needed to receive DMs
  });

  client.on(Events.InteractionCreate, (interaction) => {
    handleInteraction(interaction, { core, logger }).catch((err) => logger.error('[discord] interaction error:', err?.message || err));
  });

  client.on(Events.MessageCreate, (message) => {
    handleMessage(message, { core, botUserId: client.user.id, logger }).catch((err) => logger.error('[discord] message error:', err?.message || err));
  });

  client.on(Events.Error, (err) => logger.error('[discord] client error:', err?.message || err));
  client.rest.on('rateLimited', (info) => logger.error(`[discord] rate limited on ${info.route || info.url}: retry in ${Math.round((info.retryAfter || info.timeToReset || 0) / 1000)} s${info.global ? ' (global)' : ''}.`));

  return {
    client,
    /** Link that adds the bot to a server, known after launch(). Used for the landing page link. */
    get inviteUrl() { return client.application?.id ? inviteUrl(client.application.id) : ''; },
    send: (userId, text) => sendDm((id) => client.users.fetch(id), userId, text),
    async launch() {
      await checkDiscordAccess(token);
      let timer;
      const ready = new Promise((resolve, reject) => {
        client.once(Events.ClientReady, resolve);
        timer = setTimeout(() => reject(new Error(`Discord did not finish connecting within ${readyTimeoutMs / 1000} s. Check the log above for rate limit messages.`)), readyTimeoutMs);
      });
      ready.catch(() => {}).finally(() => clearTimeout(timer));
      try {
        await client.login(token);
      } catch (err) {
        const hint = err?.code === 'TokenInvalid'
          ? ' Check DISCORD_TOKEN in .env (Developer Portal > your app > Bot > Reset Token).'
          : '';
        throw new Error(`Discord login failed: ${err?.message || err}.${hint}`);
      }
      try {
        await ready;
      } catch (err) {
        client.destroy();
        throw err;
      }
      // Registers (or updates) the slash commands everywhere the bot is, including DMs.
      await client.application.commands.set(commandDefinitions());
      logger.log?.(`[discord] logged in as ${client.user.tag}. Slash commands registered.`);
      logger.log?.(`[discord] invite link: ${inviteUrl(client.application.id)}`);
    },
    stop() {
      return client.destroy();
    },
  };
}
