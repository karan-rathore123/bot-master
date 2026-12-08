import { Telegraf } from 'telegraf';
import { splitMessage } from '../../core/splitMessage.js';

const TELEGRAM_MAX = 4096;

function toUser(ctx) {
  return {
    platform: 'telegram',
    userId: String(ctx.from.id),
    chatId: String(ctx.chat.id),
    name: ctx.from.first_name || ctx.from.username || '',
  };
}

/** Shows "typing..." (or "sending photo...") until the work is done. */
async function withChatAction(ctx, action, fn) {
  const startedAt = Date.now();
  let timer;
  const send = () => {
    // Never show "typing..." for more than 2 minutes, even if something gets stuck.
    if (Date.now() - startedAt > 120_000) return clearInterval(timer);
    ctx.sendChatAction(action).catch(() => {});
  };
  send();
  timer = setInterval(send, 4500);
  try {
    return await fn();
  } finally {
    clearInterval(timer);
  }
}

/**
 * Uploads a picture with Node's built-in fetch instead of Telegraf's uploader.
 * Telegraf streams uploads in chunks over a kept-alive connection, which failed with
 * "socket hang up" on some networks. This sends a normal sized request with a timeout,
 * retries once, and falls back to sending the picture as a file.
 */
export async function uploadImage({ token, chatId, buffer, mimeType, caption, fetchImpl = globalThis.fetch, logger = console, timeoutMs = 45_000 }) {
  const sub = (mimeType || 'image/jpeg').split('/')[1] || 'jpeg';
  const ext = sub === 'jpeg' ? 'jpg' : sub;
  const attempts = [
    { method: 'sendPhoto', field: 'photo' },
    { method: 'sendPhoto', field: 'photo' },
    { method: 'sendDocument', field: 'document' },
  ];
  let lastError;
  for (const { method, field } of attempts) {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    if (caption) form.append('caption', caption);
    form.append(field, new Blob([buffer], { type: mimeType }), `image.${ext}`);
    const started = Date.now();
    try {
      const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.ok) return method;
      lastError = new Error(`${method} ${res.status}: ${body.description || res.statusText}`);
      // A 400 means Telegram rejected the picture itself; retrying sendPhoto won't help.
      if (res.status === 400 && method === 'sendPhoto') {
        logger.error('[telegram] photo rejected, trying as a file:', lastError.message);
        attempts.splice(1, 1);
      }
    } catch (err) {
      lastError = new Error(`${method} failed after ${Date.now() - started} ms: ${err?.cause?.code || err?.name || ''} ${err?.message || err}`);
    }
    logger.error('[telegram] image upload attempt failed:', lastError.message.replaceAll(token, '[TOKEN]'));
  }
  throw lastError;
}

async function sendReplies(ctx, replies, { token, logger }) {
  for (const r of replies) {
    if (r.type === 'image') {
      try {
        await uploadImage({ token, chatId: ctx.chat.id, buffer: r.buffer, mimeType: r.mimeType, caption: r.caption, logger });
      } catch {
        await ctx.reply('I made the image but couldn’t upload it to Telegram. Please try /create_image again in a minute.');
      }
    } else {
      for (const chunk of splitMessage(r.text, TELEGRAM_MAX)) {
        await ctx.reply(chunk, { link_preview_options: { is_disabled: true } });
      }
    }
  }
}

/**
 * Connects Telegram to the platform-independent core.
 * Returns { bot, send } where send(chatId, text) is used by the reminder scheduler.
 */
export function createTelegramAdapter({ token, core, logger = console, telegramOptions, retryDelayMs = 10_000 }) {
  let stopped = false;
  let retryTimer;
  const bot = new Telegraf(token, { handlerTimeout: 180_000, telegram: telegramOptions });
  const opts = { token, logger };
  const send = (ctx, replies) => sendReplies(ctx, replies, opts);

  const onError = (err, ctx) => {
    logger.error(`[telegram] error handling update ${ctx.update?.update_id}:`, (err?.message || String(err)).replaceAll(token, '[TOKEN]'));
    ctx.reply('Sorry, something went wrong. Please try again.').catch(() => {});
  };

  // Telegraf waits for each batch of updates to finish before fetching more, so one slow
  // AI call would freeze the bot for everyone. Run each update in the background instead.
  bot.use((ctx, next) => {
    next().catch((err) => onError(err, ctx));
  });

  bot.start((ctx) => send(ctx, core.help()));
  bot.help((ctx) => send(ctx, core.help()));
  bot.command('new', async (ctx) => send(ctx, await core.resetChat(toUser(ctx))));

  bot.command('create_image', (ctx) =>
    withChatAction(ctx, 'upload_photo', async () => send(ctx, await core.createImage(toUser(ctx), ctx.payload))));

  bot.command('find', (ctx) =>
    withChatAction(ctx, 'typing', async () => send(ctx, await core.find(toUser(ctx), ctx.payload))));

  bot.command('reminder', async (ctx) => send(ctx, await core.addReminder(toUser(ctx), ctx.payload)));
  bot.command('reminders', async (ctx) => send(ctx, await core.listReminders(toUser(ctx))));
  bot.command('delete', async (ctx) => send(ctx, await core.deleteReminder(toUser(ctx), ctx.payload)));

  bot.on('text', async (ctx) => {
    const message = ctx.message.text;
    if (message.startsWith('/')) {
      return ctx.reply('I don’t know that command. Send /help to see what I can do.');
    }

    // In groups, only answer when someone mentions the bot or replies to it.
    if (ctx.chat.type !== 'private') {
      const mention = `@${ctx.botInfo.username}`;
      const repliedToBot = ctx.message.reply_to_message?.from?.id === ctx.botInfo.id;
      if (!message.includes(mention) && !repliedToBot) return;
      return withChatAction(ctx, 'typing', async () =>
        send(ctx, await core.chat(toUser(ctx), message.replaceAll(mention, '').trim())));
    }

    return withChatAction(ctx, 'typing', async () => send(ctx, await core.chat(toUser(ctx), message)));
  });

  bot.on('message', (ctx) => {
    if (ctx.chat.type === 'private') return ctx.reply('For now I can only read text messages. Send /help to see what I can do.');
  });

  bot.catch(onError);

  let username = '';
  return {
    bot,
    /** The bot's @username (without @), known after launch(). Used for the landing page link. */
    get username() { return username; },
    async send(chatId, text) {
      for (const chunk of splitMessage(text, TELEGRAM_MAX)) {
        await bot.telegram.sendMessage(chatId, chunk);
      }
    },
    async launch() {
      username = (await bot.telegram.getMe()).username || '';
      await bot.telegram.setMyCommands([
        { command: 'create_image', description: 'Make a picture from a description' },
        { command: 'find', description: 'Search the web, e.g. /find taj mahal' },
        { command: 'reminder', description: 'Set a reminder, e.g. /reminder tomorrow 9am pay fees' },
        { command: 'reminders', description: 'See your upcoming reminders' },
        { command: 'delete', description: 'Delete a reminder by its number' },
        { command: 'new', description: 'Start a fresh conversation' },
        { command: 'help', description: 'What this bot can do' },
      ]);
      // launch() resolves only when the bot stops, so don't await it.
      // If polling stops (for example a 409 because the old copy is still running during a
      // Render deploy, or the bot is also running on your PC), try again instead of going quiet.
      const startPolling = (attempt) => {
        bot.launch({ dropPendingUpdates: attempt === 0 }).catch((err) => {
          if (stopped) return;
          const conflict = err?.response?.error_code === 409 || /\b409\b/.test(String(err?.message));
          const delay = Math.min(60_000, retryDelayMs * (attempt + 1));
          const hint = conflict ? ' Another copy of the bot is using this token (an older deploy that is still shutting down, or the bot running on your PC).' : '';
          logger.error(`[telegram] polling stopped: ${(err?.message || String(err)).replaceAll(token, '[TOKEN]')}.${hint} Retrying in ${Math.round(delay / 1000)} s.`);
          retryTimer = setTimeout(() => { if (!stopped) startPolling(attempt + 1); }, delay);
        });
      };
      startPolling(0);
    },
    stop(reason) {
      stopped = true;
      clearTimeout(retryTimer);
      bot.stop(reason);
    },
  };
}
