import { createHmac, timingSafeEqual } from 'node:crypto';
import { splitMessage } from '../../core/splitMessage.js';
import { userKey } from '../../core/user.js';

export const WHATSAPP_MAX = 4096;
export const CAPTION_MAX = 1024;
export const WEBHOOK_PATH = '/webhooks/whatsapp';

// WhatsApp lets a business send normal messages only within 24 hours of the person's last
// message. We stop 10 minutes early to be safe; after that a reminder needs an approved template.
export const SERVICE_WINDOW_MS = 24 * 60 * 60_000 - 10 * 60_000;

// Meta's error code when a normal message was sent outside the 24-hour window.
const OUTSIDE_WINDOW = 131047;

const COMMANDS = new Set(['start', 'help', 'new', 'create_image', 'find', 'reminder', 'reminders', 'delete']);

export const WHATSAPP_HELP_NOTE = 'On WhatsApp, type commands as normal messages, for example: /find taj mahal';

/** Checks Meta's X-Hub-Signature-256 header: an HMAC-SHA256 of the raw body made with the app secret. */
export function verifySignature(rawBody, header, appSecret) {
  if (!header || !appSecret) return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`);
  const given = Buffer.from(String(header));
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Splits "/find taj mahal" into { command: 'find', args: 'taj mahal' }. Returns null for plain chat. */
export function parseCommand(text) {
  const t = (text || '').trim();
  if (/^help$/i.test(t)) return { command: 'help', args: '' };
  const m = t.match(/^\/([a-z_]+)(?:@\S+)?(?:\s+([\s\S]*))?$/i);
  if (!m) return null;
  return { command: m[1].toLowerCase(), args: (m[2] || '').trim() };
}

/** Template text variables may not contain new lines, tabs or more than 4 spaces in a row. */
export function templateSafe(text, max = 900) {
  const t = String(text).replace(/ *[\r\n\t]+ */g, ' ').replace(/ {4,}/g, '   ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Pulls the incoming messages out of a webhook body. */
export function extractMessages(body) {
  const out = [];
  for (const entry of body?.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const contacts = value.contacts || [];
      for (const m of value.messages || []) {
        const contact = contacts.find((c) => (m.from && c.wa_id === m.from) || (m.from_user_id && c.user_id === m.from_user_id))
          || (contacts.length === 1 ? contacts[0] : {});
        out.push({ message: m, contact, name: contact.profile?.name || '' });
      }
    }
  }
  return out;
}

/** Pulls the delivery status updates (sent, delivered, read, failed) out of a webhook body. */
export function extractStatuses(body) {
  const out = [];
  for (const entry of body?.entry || []) {
    for (const change of entry.changes || []) out.push(...(change.value?.statuses || []));
  }
  return out;
}

function messageText(m) {
  if (m.type === 'text') return m.text?.body ?? '';
  if (m.type === 'button') return m.button?.text ?? '';
  if (m.type === 'interactive') return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? '';
  return null;
}

function graphHint(code) {
  if (code === 190) return ' The access token is invalid or expired. Temporary tokens from the API Setup page last 24 hours; make a permanent System User token (see README).';
  if (code === 131030) return ' Meta says this number is not on the test number\'s allowed list. Compare the number in this log line with WhatsApp > API Setup > "To" > Manage phone number list, in the SAME app as WHATSAPP_PHONE_NUMBER_ID. Remove it there, add it again with the country code, and verify the code.';
  if (code === 132001) return ' The reminder template was not found. Check WHATSAPP_REMINDER_TEMPLATE, its language, and that Meta approved it.';
  if (code === 200 || code === 10) return ' Meta is refusing this app. Check the app dashboard Alerts, App settings > Basic (privacy policy, icon, category), and that the token\'s System User still has the app and WhatsApp account assigned.';
  if (code === 100) return ' Check WHATSAPP_PHONE_NUMBER_ID (it is the Phone Number ID, not the phone number itself).';
  return '';
}

/** WhatsApp phone numbers (wa_id) are digits only, with the country code and no "+". */
export function isPhoneNumber(id) {
  return /^\d{6,20}$/.test(String(id));
}

/**
 * Who sent the message. Uses the phone number exactly as Meta sent it ("from", e.g. 919812345678),
 * or the business-scoped user ID ("from_user_id") when Meta hides the number.
 */
export function senderId(message, contact = {}) {
  return String(message.from || contact.wa_id || message.from_user_id || contact.user_id || '');
}

/** Small client for the WhatsApp Cloud API (Meta Graph API). */
export function createWhatsAppApi({ accessToken, phoneNumberId, graphVersion = 'v26.0', fetchImpl = globalThis.fetch, timeoutMs = 45_000 }) {
  const base = `https://graph.facebook.com/${graphVersion}`;

  async function call(path, { method = 'POST', json, form } = {}) {
    const res = await fetchImpl(`${base}/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(json ? { 'Content-Type': 'application/json' } : {}),
      },
      body: json ? JSON.stringify(json) : form,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) {
      const e = body.error || {};
      const code = e.code;
      const detail = e.error_data?.details ? ` (${e.error_data.details})` : '';
      const ids = code ? ` [code ${code}${e.error_subcode ? `, subcode ${e.error_subcode}` : ''}${e.fbtrace_id ? `, trace ${e.fbtrace_id}` : ''}]` : '';
      const err = new Error(`WhatsApp API ${res.status}: ${e.message || res.statusText}${detail}${ids}.${graphHint(code)}`.replaceAll(accessToken, '[TOKEN]'));
      err.code = code;
      err.status = res.status;
      throw err;
    }
    return body;
  }

  // WhatsApp now gives some users a business-scoped ID (like "IN.1234...") instead of a phone number.
  // Phone numbers go in "to"; those IDs go in "recipient".
  const sendMessage = async (to, payload) => {
    const target = isPhoneNumber(to) ? { to } : { recipient: to };
    try {
      return await call(`${phoneNumberId}/messages`, {
        json: { messaging_product: 'whatsapp', recipient_type: 'individual', ...target, ...payload },
      });
    } catch (err) {
      err.message = `[to ${to}] ${err.message}`;
      throw err;
    }
  };

  return {
    call,
    async getPhoneInfo() {
      return call(`${phoneNumberId}?fields=display_phone_number,verified_name`, { method: 'GET' });
    },
    async sendText(to, text) {
      const res = await sendMessage(to, { type: 'text', text: { body: text, preview_url: false } });
      return res.messages?.[0]?.id;
    },
    async uploadMedia(buffer, mimeType) {
      const sub = (mimeType || 'image/jpeg').split('/')[1] || 'jpeg';
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', mimeType);
      form.append('file', new Blob([buffer], { type: mimeType }), `image.${sub === 'jpeg' ? 'jpg' : sub}`);
      const res = await call(`${phoneNumberId}/media`, { form });
      return res.id;
    },
    async sendImage(to, mediaId, caption) {
      const image = { id: mediaId };
      if (caption) image.caption = caption;
      const res = await sendMessage(to, { type: 'image', image });
      return res.messages?.[0]?.id;
    },
    async sendTemplate(to, name, language, params) {
      const template = { name, language: { code: language } };
      if (params.length) {
        template.components = [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) }];
      }
      const res = await sendMessage(to, { type: 'template', template });
      return res.messages?.[0]?.id;
    },
    // Marks the message as read (blue ticks) and shows "typing..." until we reply (up to 25 seconds).
    async markReadAndTyping(messageId) {
      await call(`${phoneNumberId}/messages`, {
        json: { messaging_product: 'whatsapp', status: 'read', message_id: messageId, typing_indicator: { type: 'text' } },
      });
    },
  };
}

/** Sends core replies (text and images) to one WhatsApp user. */
export async function sendReplies(api, to, replies, logger = console) {
  for (const r of replies) {
    if (r.type === 'image') {
      const caption = r.caption || '';
      try {
        const mediaId = await api.uploadMedia(r.buffer, r.mimeType);
        await api.sendImage(to, mediaId, caption.length <= CAPTION_MAX ? caption : '');
      } catch (err) {
        logger.error('[whatsapp] image upload failed:', err?.message || err);
        await api.sendText(to, 'I made the image but couldn’t upload it to WhatsApp. Please try again in a minute.');
        continue;
      }
      if (caption.length > CAPTION_MAX) {
        for (const chunk of splitMessage(caption, WHATSAPP_MAX)) await api.sendText(to, chunk);
      }
    } else {
      for (const chunk of splitMessage(r.text, WHATSAPP_MAX)) {
        if (chunk) await api.sendText(to, chunk);
      }
    }
  }
}

function runCommand(core, user, { command, args }) {
  switch (command) {
    case 'start':
    case 'help': {
      const replies = core.help();
      return [...replies, { type: 'text', text: WHATSAPP_HELP_NOTE }];
    }
    case 'new': return core.resetChat(user);
    case 'create_image': return core.createImage(user, args);
    case 'find': return core.find(user, args);
    case 'reminder': return core.addReminder(user, args);
    case 'reminders': return core.listReminders(user);
    case 'delete': return core.deleteReminder(user, args);
    default: return [{ type: 'text', text: 'I don’t know that command. Send /help to see what I can do.' }];
  }
}

/**
 * Connects WhatsApp (Meta's Cloud API) to the platform-independent core.
 * Meta delivers messages to a webhook, so this returns `handleHttp(req, res)` for the
 * bot's web server, plus `send(chatId, text)` for reminders and `launch`/`stop`.
 */
export function createWhatsAppAdapter({
  accessToken,
  phoneNumberId,
  appSecret,
  verifyToken,
  reminderTemplate = '',
  templateLanguage = 'en',
  graphVersion = 'v26.0',
  core,
  store,
  api = createWhatsAppApi({ accessToken, phoneNumberId, graphVersion }),
  logger = console,
  now = () => new Date(),
  maxBodyBytes = 3 * 1024 * 1024,
}) {
  const seenIds = new Set(); // Meta may deliver the same message twice; answer it once.
  const recentReminders = new Map(); // message id -> { to, text, at }, to retry with the template
  let warnedNoTemplate = false;

  function remember(set, id, max = 2000) {
    set.add(id);
    if (set.size > max) set.delete(set.values().next().value);
  }

  async function sendTemplate(to, text) {
    return api.sendTemplate(to, reminderTemplate, templateLanguage, [templateSafe(text)]);
  }

  /** Handles one incoming WhatsApp message. Exported through the adapter for tests. */
  async function handleMessage({ message, contact = {}, name }) {
    if (!message?.id || seenIds.has(message.id)) return;
    remember(seenIds, message.id);
    const id = senderId(message, contact);
    if (!id) {
      logger.error('[whatsapp] message has no sender number or user ID; skipping.');
      return;
    }
    const user = { platform: 'whatsapp', userId: id, chatId: id, name };
    const to = id;
    logger.log?.(`[whatsapp] ${message.type} message from ${id}${name ? ` (${name})` : ''}`);

    // Every message from the person reopens the 24-hour window.
    await store.contacts.touch(userKey(user), now()).catch((err) => logger.error('[whatsapp] could not save last seen:', err?.message || err));

    const text = messageText(message);
    if (text === null) {
      if (['reaction', 'unsupported', 'system'].includes(message.type)) return;
      await api.sendText(to, 'For now I can only read text messages. Send /help to see what I can do.');
      return;
    }
    api.markReadAndTyping(message.id).catch(() => {});

    try {
      const cmd = parseCommand(text);
      const replies = cmd
        ? await runCommand(core, user, COMMANDS.has(cmd.command) ? cmd : { command: '?' })
        : await core.chat(user, text);
      await sendReplies(api, to, replies, logger);
    } catch (err) {
      logger.error('[whatsapp] handling message failed:', err?.message || err);
      await api.sendText(to, 'Sorry, something went wrong. Please try again.').catch(() => {});
    }
  }

  /** If a reminder bounced because the 24-hour window had closed, send it again as a template. */
  async function handleStatus(status) {
    if (status.status !== 'failed') return;
    const codes = (status.errors || []).map((e) => e.code);
    const pending = recentReminders.get(status.id);
    recentReminders.delete(status.id);
    logger.error(`[whatsapp] message to ${status.recipient_id} failed:`, (status.errors || []).map((e) => `${e.code} ${e.title || e.message || ''}`).join('; '));
    if (!pending || !codes.includes(OUTSIDE_WINDOW) || !reminderTemplate) return;
    try {
      await sendTemplate(pending.to, pending.text);
      logger.log?.(`[whatsapp] resent reminder to ${pending.to} using template "${reminderTemplate}".`);
    } catch (err) {
      logger.error('[whatsapp] template retry failed:', err?.message || err);
    }
  }

  /** Processes a verified webhook body. Never throws. */
  async function handleWebhookBody(body) {
    const jobs = [
      ...extractMessages(body).map((m) => handleMessage(m)),
      ...extractStatuses(body).map((s) => handleStatus(s)),
    ];
    const results = await Promise.allSettled(jobs);
    for (const r of results) if (r.status === 'rejected') logger.error('[whatsapp] webhook error:', r.reason?.message || r.reason);
  }

  /** Sends a reminder: a normal message inside the 24-hour window, otherwise the approved template. */
  async function send(chatId, text) {
    const seen = await store.contacts.lastSeen(userKey({ platform: 'whatsapp', userId: chatId }));
    const t = now();
    for (const [id, r] of recentReminders) if (t - r.at > 60 * 60_000) recentReminders.delete(id);

    const inWindow = seen && t - new Date(seen) < SERVICE_WINDOW_MS;
    if (!inWindow && reminderTemplate) {
      await sendTemplate(chatId, text.replace(/^⏰ Reminder: /, ''));
      return;
    }
    if (!inWindow && !warnedNoTemplate) {
      warnedNoTemplate = true;
      logger.error('[whatsapp] A reminder is due more than 24 hours after the person last wrote. WhatsApp will likely refuse it. Set WHATSAPP_REMINDER_TEMPLATE (see README).');
    }
    const chunks = splitMessage(text, WHATSAPP_MAX);
    for (const chunk of chunks) {
      const id = await api.sendText(chatId, chunk);
      if (id && chunks.length === 1) recentReminders.set(id, { to: chatId, text: text.replace(/^⏰ Reminder: /, ''), at: t });
    }
  }

  /**
   * Handles requests to the webhook path. Returns false for any other path,
   * so the caller can answer them (for example the health check).
   */
  function handleHttp(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== WEBHOOK_PATH) return false;

    if (req.method === 'GET') {
      // Meta checks the webhook once when you save it in the dashboard.
      const ok = url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === verifyToken;
      if (ok) {
        logger.log?.('[whatsapp] webhook verified by Meta.');
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(url.searchParams.get('hub.challenge') || '');
      } else {
        logger.error('[whatsapp] webhook verification failed: the Verify token in Meta does not match WHATSAPP_VERIFY_TOKEN.');
        res.writeHead(403);
        res.end();
      }
      return true;
    }

    if (req.method !== 'POST') {
      res.writeHead(405);
      res.end();
      return true;
    }

    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBodyBytes) tooBig = true;
      else chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) {
        res.writeHead(413);
        res.end();
        return;
      }
      const raw = Buffer.concat(chunks);
      if (!verifySignature(raw, req.headers['x-hub-signature-256'], appSecret)) {
        logger.error('[whatsapp] rejected a webhook call with a wrong signature. Check WHATSAPP_APP_SECRET.');
        res.writeHead(401);
        res.end();
        return;
      }
      // Answer Meta straight away, then do the slow AI work. Otherwise Meta retries the delivery.
      res.writeHead(200);
      res.end();
      let body;
      try {
        body = JSON.parse(raw.toString('utf8'));
      } catch {
        logger.error('[whatsapp] webhook body was not JSON.');
        return;
      }
      handleWebhookBody(body);
    });
    req.on('error', () => {
      res.writeHead(400);
      res.end();
    });
    return true;
  }

  let displayNumber = '';
  return {
    api,
    send,
    /** The bot's phone number (e.g. "+91 98765 43210"), known after launch(). Used for the landing page link. */
    get phoneNumber() { return displayNumber; },
    handleHttp,
    handleMessage,
    handleStatus,
    handleWebhookBody,
    async launch() {
      // Checks the token and Phone Number ID before saying we're connected.
      const info = await api.getPhoneInfo();
      displayNumber = info.display_phone_number || '';
      logger.log?.(`[whatsapp] using number ${info.display_phone_number || phoneNumberId}${info.verified_name ? ` (${info.verified_name})` : ''}.`);
      logger.log?.(`[whatsapp] webhook path: ${WEBHOOK_PATH}  (your public URL + this path goes in Meta > WhatsApp > Configuration)`);
      if (!reminderTemplate) logger.log?.('[whatsapp] WHATSAPP_REMINDER_TEMPLATE is not set, so reminders only reach people who wrote in the last 24 hours.');
    },
    stop() {},
  };
}
