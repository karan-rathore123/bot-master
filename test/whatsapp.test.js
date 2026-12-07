import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import http from 'node:http';
import { setup } from './helpers.js';
import { createScheduler } from '../src/core/scheduler.js';
import {
  createWhatsAppAdapter, createWhatsAppApi, verifySignature, parseCommand, templateSafe,
  extractMessages, sendReplies, WEBHOOK_PATH, CAPTION_MAX,
} from '../src/adapters/whatsapp/whatsappAdapter.js';

const quiet = { error() {}, log() {} };
const SECRET = 'app-secret';
const sign = (raw) => `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`;

function fakeApi() {
  const calls = [];
  let n = 0;
  return {
    calls,
    async sendText(to, text) { calls.push(['text', to, text]); return `wamid.${++n}`; },
    async uploadMedia(buffer, mimeType) { calls.push(['upload', mimeType]); return 'media-1'; },
    async sendImage(to, id, caption) { calls.push(['image', to, id, caption]); return `wamid.${++n}`; },
    async sendTemplate(to, name, lang, params) { calls.push(['template', to, name, lang, params]); return `wamid.${++n}`; },
    async markReadAndTyping(id) { calls.push(['read', id]); },
    async getPhoneInfo() { return { display_phone_number: '+1 555 0100' }; },
  };
}

function makeAdapter({ gemini, reminderTemplate = 'reminder_alert', nowFn } = {}) {
  let t = new Date('2026-12-07T10:00:00Z');
  const now = nowFn || (() => t);
  const { core, store } = setup({ gemini, now });
  const api = fakeApi();
  const adapter = createWhatsAppAdapter({
    accessToken: 'TOKEN', phoneNumberId: '111', appSecret: SECRET, verifyToken: 'verify-me',
    reminderTemplate, core, store, api, logger: quiet, now,
  });
  return { adapter, api, store, core, setNow: (d) => { t = d; } };
}

function webhookBody(text, { id = 'wamid.in1', from = '919800000000', type = 'text' } = {}) {
  const message = { from, id, timestamp: '1765101600', type };
  if (type === 'text') message.text = { body: text };
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: 'WABA', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { phone_number_id: '111' },
      contacts: [{ wa_id: from, profile: { name: 'Karan' } }],
      messages: [message],
    } }] }],
  };
}

test('signature check accepts Meta\'s HMAC and rejects anything else', () => {
  const raw = Buffer.from('{"a":1}');
  assert.ok(verifySignature(raw, sign(raw), SECRET));
  assert.ok(!verifySignature(raw, sign(Buffer.from('{"a":2}')), SECRET));
  assert.ok(!verifySignature(raw, undefined, SECRET));
  assert.ok(!verifySignature(raw, 'sha256=abc', SECRET));
});

test('commands are parsed from plain text', () => {
  assert.deepEqual(parseCommand('/find taj mahal'), { command: 'find', args: 'taj mahal' });
  assert.deepEqual(parseCommand('/Reminder 5pm gym'), { command: 'reminder', args: '5pm gym' });
  assert.deepEqual(parseCommand('/reminders'), { command: 'reminders', args: '' });
  assert.deepEqual(parseCommand('help'), { command: 'help', args: '' });
  assert.equal(parseCommand('hello there'), null);
  assert.equal(parseCommand('what is 1/2?'), null);
});

test('replies go to the sender exactly as Meta wrote it; user IDs use "recipient"', async () => {
  const { adapter, api } = makeAdapter();
  const body = webhookBody('hi', { id: 'bs1' });
  const m = body.entry[0].changes[0].value.messages[0];
  delete m.from;
  m.from_user_id = 'IN.123456789';
  body.entry[0].changes[0].value.contacts = [{ user_id: 'IN.123456789', profile: { name: 'K' } }];
  await adapter.handleWebhookBody(body);
  assert.deepEqual(api.calls.find((c) => c[0] === 'text'), ['text', 'IN.123456789', 'echo: hi']);

  const seen = [];
  const real = createWhatsAppApi({
    accessToken: 'T', phoneNumberId: '1',
    fetchImpl: async (url, opts) => { seen.push(JSON.parse(opts.body)); return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'x' }] }) }; },
  });
  await real.sendText('919812345678', 'a');
  await real.sendText('IN.123456789', 'b');
  assert.equal(seen[0].to, '919812345678');
  assert.equal(seen[0].recipient, undefined);
  assert.equal(seen[1].recipient, 'IN.123456789');
  assert.equal(seen[1].to, undefined);
});

test('API errors name the recipient', async () => {
  const api = createWhatsAppApi({
    accessToken: 'T', phoneNumberId: '1',
    fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 131030, message: 'Recipient phone number not in allowed list' } }) }),
  });
  await assert.rejects(api.sendText('919812345678', 'a'), /\[to 919812345678\].*Manage phone number list/);
});

test('template text has no new lines and is capped', () => {
  assert.equal(templateSafe('pay\nfees\t now     ok'), 'pay fees now   ok');
  assert.equal(templateSafe('x'.repeat(2000)).length, 900);
});

test('extracts the sender name with each message', () => {
  const [m] = extractMessages(webhookBody('hi'));
  assert.equal(m.message.text.body, 'hi');
  assert.equal(m.name, 'Karan');
});

test('plain text goes to chat and marks the message read', async () => {
  const { adapter, api } = makeAdapter();
  await adapter.handleWebhookBody(webhookBody('hello'));
  assert.deepEqual(api.calls[0], ['read', 'wamid.in1']);
  assert.deepEqual(api.calls[1], ['text', '919800000000', 'echo: hello']);
});

test('the same message delivered twice is answered once', async () => {
  const { adapter, api } = makeAdapter();
  await adapter.handleWebhookBody(webhookBody('hello'));
  await adapter.handleWebhookBody(webhookBody('hello'));
  assert.equal(api.calls.filter((c) => c[0] === 'text').length, 1);
});

test('/reminder and /reminders work as typed text', async () => {
  const { adapter, api, store } = makeAdapter();
  await adapter.handleWebhookBody(webhookBody('/reminder in 2 hours gym', { id: 'a' }));
  await adapter.handleWebhookBody(webhookBody('/reminders', { id: 'b' }));
  const texts = api.calls.filter((c) => c[0] === 'text').map((c) => c[2]);
  assert.match(texts[0], /gym/);
  assert.match(texts[1], /1\./);
  const list = await store.reminders.listPending('whatsapp:919800000000');
  assert.equal(list[0].platform, 'whatsapp');
  assert.equal(list[0].chatId, '919800000000');
});

test('/help adds a WhatsApp note; unknown commands get a hint', async () => {
  const { adapter, api } = makeAdapter();
  await adapter.handleWebhookBody(webhookBody('/help', { id: 'a' }));
  await adapter.handleWebhookBody(webhookBody('/nope', { id: 'b' }));
  const texts = api.calls.filter((c) => c[0] === 'text').map((c) => c[2]);
  assert.match(texts[0], /\/create_image/);
  assert.match(texts[1], /type commands as normal messages/);
  assert.match(texts[2], /don’t know that command/);
});

test('/create_image uploads the picture and sends it as an image', async () => {
  const { adapter, api } = makeAdapter();
  await adapter.handleWebhookBody(webhookBody('/create_image a cat', { id: 'img' }));
  assert.deepEqual(api.calls.find((c) => c[0] === 'upload'), ['upload', 'image/png']);
  const img = api.calls.find((c) => c[0] === 'image');
  assert.equal(img[1], '919800000000');
  assert.equal(img[2], 'media-1');
});

test('a long caption is sent as text after the image', async () => {
  const api = fakeApi();
  await sendReplies(api, '1', [{ type: 'image', buffer: Buffer.from('x'), mimeType: 'image/jpeg', caption: 'y'.repeat(CAPTION_MAX + 1) }], quiet);
  assert.equal(api.calls[1][3], '');
  assert.equal(api.calls[2][0], 'text');
});

test('non-text messages get a polite reply', async () => {
  const { adapter, api } = makeAdapter();
  await adapter.handleWebhookBody(webhookBody('', { type: 'audio' }));
  assert.match(api.calls[0][2], /only read text/);
});

test('reminder inside 24 hours is a normal message, after that it uses the template', async () => {
  const { adapter, api, store, setNow } = makeAdapter();
  await adapter.handleWebhookBody(webhookBody('/reminder in 1 hour gym', { id: 'r1' }));
  await adapter.handleWebhookBody(webhookBody('/reminder in 2 days pay fees', { id: 'r2' }));
  api.calls.length = 0;
  const scheduler = createScheduler({ store, senders: { whatsapp: adapter.send }, logger: quiet, now: () => new Date('2026-12-07T11:01:00Z') });
  setNow(new Date('2026-12-07T11:01:00Z'));
  await scheduler.tick();
  assert.deepEqual(api.calls, [['text', '919800000000', '⏰ Reminder: gym']]);

  api.calls.length = 0;
  const later = new Date('2026-12-09T10:01:00Z');
  setNow(later);
  await createScheduler({ store, senders: { whatsapp: adapter.send }, logger: quiet, now: () => later }).tick();
  assert.deepEqual(api.calls, [['template', '919800000000', 'reminder_alert', 'en', ['pay fees']]]);
});

test('a reminder refused for the 24-hour rule is resent with the template', async () => {
  const { adapter, api, store } = makeAdapter();
  await store.contacts.touch('whatsapp:5', new Date('2026-12-07T09:00:00Z'));
  await adapter.send('5', '⏰ Reminder: call mom');
  const id = 'wamid.1';
  await adapter.handleStatus({ id, status: 'failed', recipient_id: '5', errors: [{ code: 131047, title: 'Re-engagement message' }] });
  assert.deepEqual(api.calls.at(-1), ['template', '5', 'reminder_alert', 'en', ['call mom']]);
});

test('without a template, an old contact still gets a normal message attempt', async () => {
  const { adapter, api } = makeAdapter({ reminderTemplate: '' });
  await adapter.send('7', '⏰ Reminder: x');
  assert.deepEqual(api.calls, [['text', '7', '⏰ Reminder: x']]);
});

test('API client sends the right Graph API requests and hides the token in errors', async () => {
  const seen = [];
  const api = createWhatsAppApi({
    accessToken: 'SECRET_TOKEN', phoneNumberId: '111', graphVersion: 'v26.0',
    fetchImpl: async (url, opts) => {
      seen.push({ url, opts });
      if (url.endsWith('/media')) return { ok: true, status: 200, json: async () => ({ id: 'm1' }) };
      if (opts.body?.includes?.('template')) {
        return { ok: false, status: 400, json: async () => ({ error: { code: 132001, message: 'Template name does not exist SECRET_TOKEN' } }) };
      }
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.X' }] }) };
    },
  });
  assert.equal(await api.sendText('919800000000', 'hi'), 'wamid.X');
  assert.equal(seen[0].url, 'https://graph.facebook.com/v26.0/111/messages');
  assert.equal(seen[0].opts.headers.Authorization, 'Bearer SECRET_TOKEN');
  assert.deepEqual(JSON.parse(seen[0].opts.body), { messaging_product: 'whatsapp', recipient_type: 'individual', to: '919800000000', type: 'text', text: { body: 'hi', preview_url: false } });

  assert.equal(await api.uploadMedia(Buffer.from('x'), 'image/jpeg'), 'm1');
  assert.equal(seen[1].opts.body.get('messaging_product'), 'whatsapp');
  assert.equal(seen[1].opts.body.get('file').name, 'image.jpg');

  await assert.rejects(api.sendTemplate('9', 'nope', 'en', ['x']), (err) => {
    assert.equal(err.code, 132001);
    assert.ok(!err.message.includes('SECRET_TOKEN'));
    assert.match(err.message, /WHATSAPP_REMINDER_TEMPLATE/);
    return true;
  });
});

test('webhook: GET verification and signed POSTs over real HTTP', async () => {
  const { adapter, api } = makeAdapter();
  const server = http.createServer((req, res) => {
    if (adapter.handleHttp(req, res)) return;
    res.end('ok');
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    let res = await fetch(`${base}${WEBHOOK_PATH}?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '12345');

    res = await fetch(`${base}${WEBHOOK_PATH}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`);
    assert.equal(res.status, 403);

    const raw = JSON.stringify(webhookBody('hello', { id: 'http1' }));
    res = await fetch(`${base}${WEBHOOK_PATH}`, { method: 'POST', body: raw, headers: { 'X-Hub-Signature-256': 'sha256=bad' } });
    assert.equal(res.status, 401);

    res = await fetch(`${base}${WEBHOOK_PATH}`, { method: 'POST', body: raw, headers: { 'X-Hub-Signature-256': sign(Buffer.from(raw)) } });
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(api.calls.find((c) => c[0] === 'text'), ['text', '919800000000', 'echo: hello']);

    res = await fetch(`${base}/`);
    assert.equal(await res.text(), 'ok');
  } finally {
    server.close();
  }
});
