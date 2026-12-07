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
  const send = () => ctx.sendChatAction(action).catch(() => {});
  send();
  const timer = setInterval(send, 4500);
  try {
    return await fn();
  } finally {
    clearInterval(timer);
  }
}

async function sendReplies(ctx, replies) {
  for (const r of replies) {
    if (r.type === 'image') {
      await ctx.replyWithPhoto({ source: r.buffer }, r.caption ? { caption: r.caption } : undefined);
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
export function createTelegramAdapter({ token, core, logger = console }) {
  const bot = new Telegraf(token, { handlerTimeout: 120_000 });

  bot.start((ctx) => sendReplies(ctx, core.help()));
  bot.help((ctx) => sendReplies(ctx, core.help()));
  bot.command('new', async (ctx) => sendReplies(ctx, await core.resetChat(toUser(ctx))));

  bot.command('create_image', (ctx) =>
    withChatAction(ctx, 'upload_photo', async () => sendReplies(ctx, await core.createImage(toUser(ctx), ctx.payload))));

  bot.command('reminder', async (ctx) => sendReplies(ctx, await core.addReminder(toUser(ctx), ctx.payload)));
  bot.command('reminders', async (ctx) => sendReplies(ctx, await core.listReminders(toUser(ctx))));
  bot.command('delete', async (ctx) => sendReplies(ctx, await core.deleteReminder(toUser(ctx), ctx.payload)));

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
        sendReplies(ctx, await core.chat(toUser(ctx), message.replaceAll(mention, '').trim())));
    }

    return withChatAction(ctx, 'typing', async () => sendReplies(ctx, await core.chat(toUser(ctx), message)));
  });

  bot.on('message', (ctx) => {
    if (ctx.chat.type === 'private') return ctx.reply('For now I can only read text messages. Send /help to see what I can do.');
  });

  bot.catch((err, ctx) => {
    logger.error(`[telegram] error handling update ${ctx.update?.update_id}:`, err?.message || err);
    ctx.reply('Sorry, something went wrong. Please try again.').catch(() => {});
  });

  return {
    bot,
    async send(chatId, text) {
      for (const chunk of splitMessage(text, TELEGRAM_MAX)) {
        await bot.telegram.sendMessage(chatId, chunk);
      }
    },
    async launch() {
      await bot.telegram.setMyCommands([
        { command: 'create_image', description: 'Make a picture from a description' },
        { command: 'reminder', description: 'Set a reminder, e.g. /reminder tomorrow 9am pay fees' },
        { command: 'reminders', description: 'See your upcoming reminders' },
        { command: 'delete', description: 'Delete a reminder by its number' },
        { command: 'new', description: 'Start a fresh conversation' },
        { command: 'help', description: 'What this bot can do' },
      ]);
      // launch() resolves only when the bot stops, so don't await it.
      bot.launch({ dropPendingUpdates: true }).catch((err) => {
        logger.error('[telegram] stopped:', err?.message || err);
        process.exitCode = 1;
      });
    },
    stop(reason) {
      bot.stop(reason);
    },
  };
}
