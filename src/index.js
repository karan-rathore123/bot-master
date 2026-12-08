import http from 'node:http';
import { config, assertRequired, whatsappEnabled, appEnabled } from './config.js';
import { createGeminiClient } from './core/gemini.js';
import { createBotCore, withTimeout } from './core/botCore.js';
import { createCloudflareImageClient } from './core/cloudflareImages.js';
import { createWikipediaClient } from './core/wikipedia.js';
import { createCloudflareTextClient } from './core/cloudflareText.js';
import { createChatRouter } from './core/chatRouter.js';
import { createScheduler } from './core/scheduler.js';
import { createMemoryStore } from './store/memoryStore.js';
import { createMongoStore } from './store/mongoStore.js';
import { createTelegramAdapter } from './adapters/telegram/telegramAdapter.js';
import { createDiscordAdapter } from './adapters/discord/discordAdapter.js';
import { createWhatsAppAdapter } from './adapters/whatsapp/whatsappAdapter.js';
import { buildLinks, renderLandingPage, DEFAULT_LINKS } from './web/landingPage.js';

async function main() {
  assertRequired();

  let store;
  if (config.mongoUri) {
    store = await createMongoStore(config.mongoUri);
    console.log('Connected to MongoDB.');
  } else {
    store = createMemoryStore();
    console.warn('MONGODB_URI is not set: using memory only. Chats and reminders are lost on restart.');
  }

  const gemini = createGeminiClient({
    apiKey: config.geminiApiKey,
    chatModel: config.chatModel,
    fallbackModels: config.chatFallbackModels,
    imageModel: config.imageModel,
  });
  const images = config.imageProvider === 'cloudflare'
    ? createCloudflareImageClient({
      accountId: config.cloudflareAccountId,
      apiToken: config.cloudflareApiToken,
      model: config.cloudflareImageModel,
    })
    : gemini;
  const hasCloudflare = Boolean(config.cloudflareAccountId && config.cloudflareApiToken);
  const chatClients = {
    gemini,
    cloudflare: hasCloudflare
      ? createCloudflareTextClient({ accountId: config.cloudflareAccountId, apiToken: config.cloudflareApiToken, model: config.cloudflareTextModel })
      : null,
  };
  const chatProviders = config.chatProviders
    .filter((name) => chatClients[name])
    .map((name) => ({ name, client: chatClients[name] }));
  if (!chatProviders.length) throw new Error('No usable chat provider. Check CHAT_PROVIDERS and your keys.');
  const chatAi = createChatRouter({ providers: chatProviders });

  const core = createBotCore({ store, gemini: chatAi, images, wikipedia: createWikipediaClient(), config });

  // Each chat app is an adapter. Each one starts only when its token is set.
  // Reminders remember which app they came from, so the scheduler uses the matching sender.
  const adapters = {};
  if (config.telegramToken && appEnabled('telegram')) adapters.telegram = createTelegramAdapter({ token: config.telegramToken, core });
  if (config.discordToken && appEnabled('discord')) adapters.discord = createDiscordAdapter({ token: config.discordToken, core });
  if (whatsappEnabled()) adapters.whatsapp = createWhatsAppAdapter({ ...config.whatsapp, core, store });
  const senders = Object.fromEntries(Object.entries(adapters).map(([name, a]) => [name, a.send]));

  const scheduler = createScheduler({ store, senders });

  // Web server: the landing page at /, WhatsApp's webhook, and /health so hosts like
  // Render or Railway (and UptimeRobot) can see the bot is alive.
  const landingLinks = () => buildLinks({
    whatsappNumber: config.landing.whatsappNumber || adapters.whatsapp?.phoneNumber || DEFAULT_LINKS.whatsappNumber,
    telegramUsername: config.landing.telegramUsername || adapters.telegram?.username || DEFAULT_LINKS.telegramUsername,
    discordInviteUrl: config.landing.discordInviteUrl || adapters.discord?.inviteUrl || DEFAULT_LINKS.discordInviteUrl,
  });
  const server = http.createServer((req, res) => {
    if (adapters.whatsapp?.handleHttp(req, res)) return;
    const path = (req.url || '/').split('?')[0];
    if (path === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : renderLandingPage(landingLinks()));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  });
  server.listen(config.port, () => console.log(`Web server on port ${config.port}: landing page at http://localhost:${config.port}/ (plus /health${adapters.whatsapp ? ' and the WhatsApp webhook' : ''})`));

  // Start every app at the same time, each with a time limit, so one app that hangs
  // (for example Discord blocking the host's network) can't hold up the others or reminders.
  // If one app fails to start, keep the others running.
  const retrying = new Set();
  const label = (name) => `${name[0].toUpperCase()}${name.slice(1)}`;
  const startApp = async (name, adapter) => {
    try {
      await withTimeout(adapter.launch(), 90_000);
      adapters[name] = adapter;
      senders[name] = adapter.send;
      retrying.delete(name);
      console.log(`${label(name)} connected.`);
      return true;
    } catch (err) {
      console.error(`[${name}] could not start: ${err.message || err}`);
      try { await adapter.stop?.('startup failed'); } catch { /* not running */ }
      delete adapters[name];
      delete senders[name];
      // When the service says "try again in N seconds" (Discord's 429), do that instead of giving up.
      if (err.retryAfterMs) {
        retrying.add(name);
        const delay = err.retryAfterMs + 5_000;
        console.log(`[${name}] will try to connect again at ${new Date(Date.now() + delay).toISOString()}.`);
        setTimeout(() => startApp(name, adapter), delay);
      }
      return false;
    }
  };
  const allApps = Object.entries(adapters);
  await Promise.all(allApps.map(([name, adapter]) => startApp(name, adapter)));
  if (!Object.keys(adapters).length && !retrying.size) throw new Error('No chat app could start. See the errors above.');
  scheduler.start();
  const imageModel = config.imageProvider === 'cloudflare' ? `Cloudflare ${config.cloudflareImageModel}` : `Gemini ${config.imageModel}`;
  const chatNames = chatProviders.map((p) => (p.name === 'gemini' ? `Gemini ${config.chatModel}` : `Cloudflare ${config.cloudflareTextModel}`)).join(' -> ');
  console.log(`Bot is running on ${Object.keys(adapters).join(', ')} (chat: ${chatNames}, images: ${imageModel}).`);

  const shutdown = async (signal) => {
    console.log(`${signal} received, shutting down...`);
    scheduler.stop();
    for (const adapter of Object.values(adapters)) {
      try { await adapter.stop(signal); } catch { /* already stopped */ }
    }
    server.close();
    await store.close();
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
