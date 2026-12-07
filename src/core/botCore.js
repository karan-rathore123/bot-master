import { userKey } from './user.js';
import { RateLimiter, formatWait, MINUTE, HOUR, DAY } from './rateLimiter.js';
import { friendlyGeminiError, describeGeminiError } from './gemini.js';
import { parseReminder, formatWhen } from './reminderParser.js';

const SYSTEM_INSTRUCTION = [
  'You are Bot Master, a friendly and helpful assistant inside a chat app.',
  'Answer clearly and concisely. Prefer short paragraphs and simple lists.',
  'Your replies are shown as plain text, so do not use Markdown headings, tables or bold markers.',
  'If someone asks for an image, tell them to use /create_image followed by a description.',
  'If someone needs up-to-date facts or news, suggest /find followed by the topic.',
  'If someone asks to be reminded of something, tell them to use /reminder, for example "/reminder tomorrow 9am pay fees".',
].join(' ');

export const HELP_TEXT = [
  'Hi! Here is what I can do:',
  '',
  'Just type a message to chat with me, like you would with Gemini.',
  'In groups and Discord servers, mention me (@ my name) to chat. In private chats and DMs, just type.',
  '/create_image <description> makes a picture. Example: /create_image a cat astronaut on the moon',
  '/find <topic> searches the web and gives a short answer with a photo. Example: /find taj mahal',
  '/reminder <when> <what> sets a reminder. Example: /reminder tomorrow 9am pay fees',
  '/reminders shows your upcoming reminders',
  '/delete <number> deletes a reminder from the /reminders list',
  '/new starts a fresh conversation (I forget the earlier chat)',
  '/help shows this message',
].join('\n');

/** Backstop in case a network call never settles: fail after `ms` instead of hanging forever. */
export function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`Timed out after ${ms} ms`), { status: 'timeout' })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const FIND_INSTRUCTION = [
  'You answer questions using Google Search results.',
  'Give a clear, factual answer in about 80 to 150 words of plain text.',
  'For a place, person or thing, describe what it is and the key facts.',
  'Do not use Markdown, headings, bold markers or bullet symbols. Do not include links.',
].join(' ');

const REMINDER_ERRORS = {
  empty: 'Tell me when and what. Example: /reminder tomorrow 9am pay fees',
  no_time: "I couldn't find a time in that. Try something like: /reminder in 30 minutes call mom, or /reminder 15 Dec 6pm submit assignment",
  no_text: 'What should I remind you about? Example: /reminder tomorrow 9am pay fees',
  past: 'That time has already passed. Please pick a time in the future.',
  too_far: 'Reminders can be set up to one year ahead.',
};

/**
 * Platform-independent bot logic. Adapters (Telegram, Discord, Slack, WhatsApp...)
 * call these handlers and render the result. Every handler returns a list of replies:
 *   { type: 'text', text } or { type: 'image', buffer, mimeType, caption }
 */
export function createBotCore({ store, gemini, images = gemini, wikipedia = null, config, logger = console, now = () => new Date(), aiTimeoutMs = 100_000 }) {
  const chatLimiter = new RateLimiter([
    { windowMs: MINUTE, max: config.limits.chatPerMinute },
    { windowMs: DAY, max: config.limits.chatPerDay },
  ], () => now().getTime());
  const imageLimiter = new RateLimiter([
    { windowMs: HOUR, max: config.limits.imagePerHour },
    { windowMs: DAY, max: config.limits.imagePerDay },
  ], () => now().getTime());

  const findLimiter = new RateLimiter([
    { windowMs: MINUTE, max: config.limits.findPerMinute ?? 3 },
    { windowMs: DAY, max: config.limits.findPerDay ?? 30 },
  ], () => now().getTime());

  // Handle one message at a time per user so the chat history stays in order.
  const queues = new Map();
  function serialize(key, fn) {
    const prev = queues.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    const tail = next.catch(() => {});
    queues.set(key, tail);
    tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
    return next;
  }

  const text = (t) => [{ type: 'text', text: t }];

  return {
    help() {
      return text(HELP_TEXT);
    },

    async chat(user, message) {
      const key = userKey(user);
      const msg = (message || '').trim();
      if (!msg) return text('Send me a message and I will reply.');
      if (msg.length > 8000) return text('That message is too long. Please keep it under 8000 characters.');

      const limit = chatLimiter.take(key);
      if (!limit.ok) return text(`You're sending messages quickly. Please wait ${formatWait(limit.retryAfterMs)} and try again.`);

      return serialize(key, async () => {
        try {
          const history = await store.conversations.get(key);
          const reply = await withTimeout(gemini.chat({ systemInstruction: SYSTEM_INSTRUCTION, history, message: msg }), aiTimeoutMs);
          if (!reply.text) {
            return text(reply.blockReason
              ? "I can't help with that one. Try asking something else."
              : "I didn't get a reply from the AI. Please try again.");
          }
          await store.conversations.append(key, [
            { role: 'user', text: msg },
            { role: 'model', text: reply.text },
          ], config.historyLimit);
          return text(reply.text);
        } catch (err) {
          logger.error('[chat] error', describeGeminiError(err));
          if (err?.allProvidersFailed) {
            return text([
              "I can't chat right now because the AI services are unavailable. Please use a command instead:",
              '/find <topic> to look something up',
              '/create_image <description> to make a picture',
              '/reminder <when> <what> to set a reminder',
              '/help for everything I can do',
            ].join('\n'));
          }
          return text(friendlyGeminiError(err));
        }
      });
    },

    async resetChat(user) {
      await store.conversations.clear(userKey(user));
      return text('Done. I have forgotten our earlier conversation. What would you like to talk about?');
    },

    async createImage(user, prompt) {
      const p = (prompt || '').trim();
      if (!p) return text('Describe the picture you want. Example: /create_image a cat astronaut on the moon');
      if (p.length > 2000) return text('That description is too long. Please keep it under 2000 characters.');

      // Only successful images count toward the limit.
      const key = userKey(user);
      const limit = imageLimiter.check(key);
      if (!limit.ok) return text(`You've reached the image limit for now. You can make another one in ${formatWait(limit.retryAfterMs)}.`);

      try {
        const started = Date.now();
        const result = await withTimeout(images.generateImage({ prompt: p }), aiTimeoutMs);
        logger.log?.(`[image] generated in ${Date.now() - started} ms (${result.image ? `${result.image.buffer.length} bytes` : 'no image'})`);
        if (!result.image) {
          return text(result.text
            ? `I couldn't make that image. ${result.text}`
            : "I couldn't make that image. It may have been blocked by safety filters. Try a different description.");
        }
        imageLimiter.record(key);
        return [{ type: 'image', buffer: result.image.buffer, mimeType: result.image.mimeType, caption: result.text.slice(0, 900) }];
      } catch (err) {
        logger.error('[image] error', describeGeminiError(err));
        return text(friendlyGeminiError(err, { feature: 'image' }));
      }
    },

    async find(user, query) {
      const q = (query || '').trim();
      if (!q) return text('What should I look up? Example: /find taj mahal');
      if (q.length > 500) return text('Please keep your search under 500 characters.');

      const key = userKey(user);
      const limit = findLimiter.check(key);
      if (!limit.ok) return text(`You've reached the search limit for now. Try again in ${formatWait(limit.retryAfterMs)}.`);

      const [answer, wiki] = await Promise.allSettled([
        withTimeout(gemini.find({ query: q, systemInstruction: FIND_INSTRUCTION }), aiTimeoutMs),
        wikipedia ? withTimeout(wikipedia.lookup(q), 20_000) : Promise.resolve(null),
      ]);
      if (answer.status === 'rejected') logger.error('[find] Gemini search error', describeGeminiError(answer.reason));
      if (wiki.status === 'rejected') logger.error('[find] Wikipedia error', wiki.reason?.message || wiki.reason);
      const page = wiki.status === 'fulfilled' ? wiki.value : null;

      let body;
      let sourcesLine = '';
      if (answer.status === 'fulfilled' && answer.value.text) {
        body = answer.value.text.trim();
        const names = answer.value.sources.slice(0, 3).map((s) => s.title);
        if (names.length) sourcesLine = `Sources: ${names.join(', ')}`;
      } else if (page?.extract) {
        // AI search unavailable: fall back to Wikipedia's own summary.
        body = page.extract;
        sourcesLine = `Source: Wikipedia, ${page.pageUrl}`;
      } else if (answer.status === 'rejected') {
        return text(friendlyGeminiError(answer.reason));
      } else {
        return text(`I couldn't find anything about "${q}". Try different words.`);
      }

      let photo = null;
      if (page?.imageUrl) {
        try {
          photo = await withTimeout(wikipedia.downloadImage(page.imageUrl), 20_000);
        } catch (err) {
          logger.error('[find] photo download failed', err?.message || err);
        }
      }

      findLimiter.record(key);
      const photoLine = photo ? `Photo: Wikipedia, ${page.title}` : '';
      const fullText = [body, [sourcesLine, photoLine].filter(Boolean).join('\n')].filter(Boolean).join('\n\n');
      if (!photo) return text(fullText);
      if (fullText.length <= 1024) return [{ type: 'image', buffer: photo.buffer, mimeType: photo.mimeType, caption: fullText }];
      return [
        { type: 'image', buffer: photo.buffer, mimeType: photo.mimeType, caption: page.title },
        { type: 'text', text: fullText },
      ];
    },

    async addReminder(user, args) {
      const key = userKey(user);
      const parsed = parseReminder(args, { now: now(), timezone: config.defaultTimezone });
      if (parsed.error) return text(REMINDER_ERRORS[parsed.error]);

      const maxPending = config.limits.maxPendingReminders;
      if (maxPending > 0 && (await store.reminders.countPending(key)) >= maxPending) {
        return text(`You already have ${config.limits.maxPendingReminders} upcoming reminders. Delete one with /delete before adding more.`);
      }

      await store.reminders.create({
        userKey: key,
        platform: user.platform,
        chatId: String(user.chatId),
        text: parsed.text,
        remindAt: parsed.remindAt,
      });
      return text(`Reminder set for ${formatWhen(parsed.remindAt, config.defaultTimezone)}: ${parsed.text}`);
    },

    async listReminders(user) {
      const list = await store.reminders.listPending(userKey(user));
      if (!list.length) return text('You have no upcoming reminders. Add one with /reminder tomorrow 9am pay fees');
      const lines = list.map((r, i) => `${i + 1}. ${formatWhen(r.remindAt, config.defaultTimezone)}: ${r.text}`);
      return text(['Your upcoming reminders:', ...lines, '', 'To delete one, send /delete followed by its number.'].join('\n'));
    },

    async deleteReminder(user, args) {
      const n = Number.parseInt((args || '').trim(), 10);
      if (!Number.isInteger(n) || n < 1) return text('Send /delete followed by the reminder number from /reminders. Example: /delete 2');
      const list = await store.reminders.listPending(userKey(user));
      const target = list[n - 1];
      if (!target) return text(`There is no reminder number ${n}. Send /reminders to see the list.`);
      const ok = await store.reminders.cancel(userKey(user), target.id);
      return text(ok ? `Deleted reminder: ${target.text}` : 'That reminder was already sent or deleted.');
    },
  };
}
