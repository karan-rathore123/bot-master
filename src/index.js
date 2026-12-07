import http from 'node:http';
import { config, assertRequired } from './config.js';
import { createGeminiClient } from './core/gemini.js';
import { createBotCore } from './core/botCore.js';
import { createCloudflareImageClient } from './core/cloudflareImages.js';
import { createWikipediaClient } from './core/wikipedia.js';
import { createCloudflareTextClient } from './core/cloudflareText.js';
import { createChatRouter } from './core/chatRouter.js';
import { createScheduler } from './core/scheduler.js';
import { createMemoryStore } from './store/memoryStore.js';
import { createMongoStore } from './store/mongoStore.js';
import { createTelegramAdapter } from './adapters/telegram/telegramAdapter.js';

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

  // Each chat app is an adapter. Add Discord, Slack or WhatsApp here later.
  const telegram = createTelegramAdapter({ token: config.telegramToken, core });
  const senders = { telegram: telegram.send };

  const scheduler = createScheduler({ store, senders });

  // Small health endpoint so hosts like Render or Railway can see the bot is alive.
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  });
  server.listen(config.port, () => console.log(`Health check on port ${config.port}`));

  await telegram.launch();
  scheduler.start();
  const imageModel = config.imageProvider === 'cloudflare' ? `Cloudflare ${config.cloudflareImageModel}` : `Gemini ${config.imageModel}`;
  const chatNames = chatProviders.map((p) => (p.name === 'gemini' ? `Gemini ${config.chatModel}` : `Cloudflare ${config.cloudflareTextModel}`)).join(' -> ');
  console.log(`Bot is running (chat: ${chatNames}, images: ${imageModel}).`);

  const shutdown = async (signal) => {
    console.log(`${signal} received, shutting down...`);
    scheduler.stop();
    telegram.stop(signal);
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
