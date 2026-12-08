import 'dotenv/config';

function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n) || n < 0) throw new Error(`${name} must be a non-negative whole number, got "${raw}"`);
  return n;
}

// Forgive common copy-paste mistakes: spaces, quotes, or the "MONGODB_URI=" name pasted twice.
function cleanMongoUri(raw) {
  let v = (raw || '').trim().replace(/^MONGODB_URI\s*=\s*/i, '').trim();
  v = v.replace(/^['"]|['"]$/g, '').trim();
  return v;
}

export const config = {
  telegramToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  // Discord starts only when this is set. See the README for the Developer Portal steps.
  discordToken: (process.env.DISCORD_TOKEN || '').trim(),
  // WhatsApp (Meta Cloud API) starts only when the access token and Phone Number ID are set.
  whatsapp: {
    accessToken: (process.env.WHATSAPP_ACCESS_TOKEN || '').trim(),
    phoneNumberId: (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
    appSecret: (process.env.WHATSAPP_APP_SECRET || '').trim(),
    verifyToken: (process.env.WHATSAPP_VERIFY_TOKEN || '').trim(),
    // Approved message template used for reminders after the 24-hour window. Empty = no template.
    reminderTemplate: (process.env.WHATSAPP_REMINDER_TEMPLATE || '').trim(),
    templateLanguage: (process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en').trim(),
    graphVersion: (process.env.WHATSAPP_GRAPH_VERSION || 'v26.0').trim(),
  },
  // Optional: only start these apps, e.g. "discord" or "telegram,whatsapp". Empty = every app whose token is set.
  enabledApps: (process.env.ENABLED_APPS || '').split(',').map((a) => a.trim().toLowerCase()).filter(Boolean),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  mongoUri: cleanMongoUri(process.env.MONGODB_URI),
  chatModel: process.env.GEMINI_CHAT_MODEL || 'gemini-3.8-flash',
  // Tried in order when the chat model has no quota for this key (comma separated).
  chatFallbackModels: (process.env.GEMINI_CHAT_FALLBACK_MODELS || 'gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite')
    .split(',').map((m) => m.trim()).filter(Boolean),
  imageModel: process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image',
  // Which service makes /create_image pictures: "cloudflare" or "gemini".
  // If not set, Cloudflare is used when its account ID and token are filled in.
  imageProvider: (process.env.IMAGE_PROVIDER || (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN ? 'cloudflare' : 'gemini')).trim().toLowerCase(),
  cloudflareAccountId: (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim(),
  cloudflareApiToken: (process.env.CLOUDFLARE_API_TOKEN || '').trim(),
  cloudflareTextModel: (process.env.CLOUDFLARE_TEXT_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast').trim(),
  // Chat providers in the order they are tried. Cloudflare is skipped if its keys are missing.
  chatProviders: (process.env.CHAT_PROVIDERS || 'gemini,cloudflare').split(',').map((p) => p.trim().toLowerCase()).filter(Boolean),
  cloudflareImageModel: (process.env.CLOUDFLARE_IMAGE_MODEL || '@cf/black-forest-labs/flux-1-schnell').trim(),
  defaultTimezone: process.env.DEFAULT_TIMEZONE || 'Asia/Kolkata',
  historyLimit: int('CHAT_HISTORY_LIMIT', 20),
  limits: {
    chatPerMinute: int('CHAT_LIMIT_PER_MINUTE', 10),
    chatPerDay: int('CHAT_LIMIT_PER_DAY', 200),
    imagePerHour: int('IMAGE_LIMIT_PER_HOUR', 3),
    imagePerDay: int('IMAGE_LIMIT_PER_DAY', 10),
    findPerMinute: int('FIND_LIMIT_PER_MINUTE', 3),
    findPerDay: int('FIND_LIMIT_PER_DAY', 30),
    maxPendingReminders: int('MAX_PENDING_REMINDERS', 25),
  },
  port: int('PORT', 3000),
  // Landing page links (GET /). All optional: the bot finds them itself once each app connects.
  landing: {
    whatsappNumber: (process.env.LANDING_WHATSAPP_NUMBER || '').trim(),
    telegramUsername: (process.env.LANDING_TELEGRAM_USERNAME || '').trim(),
    discordInviteUrl: (process.env.LANDING_DISCORD_INVITE_URL || '').trim(),
  },
};

export function appEnabled(name) {
  return !config.enabledApps.length || config.enabledApps.includes(name);
}

export function whatsappEnabled() {
  return appEnabled('whatsapp') && Boolean(config.whatsapp.accessToken && config.whatsapp.phoneNumberId);
}

export function assertRequired() {
  const missing = [];
  const wa = config.whatsapp;
  const whatsappOn = Boolean(wa.accessToken || wa.phoneNumberId);
  if (!config.telegramToken && !config.discordToken && !whatsappOn) {
    missing.push('TELEGRAM_BOT_TOKEN, DISCORD_TOKEN or the WHATSAPP_ settings');
  }
  if (whatsappOn) {
    for (const [key, name] of [['accessToken', 'WHATSAPP_ACCESS_TOKEN'], ['phoneNumberId', 'WHATSAPP_PHONE_NUMBER_ID'], ['appSecret', 'WHATSAPP_APP_SECRET'], ['verifyToken', 'WHATSAPP_VERIFY_TOKEN']]) {
      if (!wa[key]) missing.push(name);
    }
  }
  if (!config.geminiApiKey) missing.push('GEMINI_API_KEY');
  if (config.mongoUri && !/^mongodb(\+srv)?:\/\//.test(config.mongoUri)) {
    throw new Error(
      `MONGODB_URI in .env must start with mongodb+srv:// or mongodb://, but it starts with "${config.mongoUri.slice(0, 12)}...". `
      + 'Check that the line looks like MONGODB_URI=mongodb+srv://... with nothing else before the link.',
    );
  }
  if (!['cloudflare', 'gemini'].includes(config.imageProvider)) {
    throw new Error(`IMAGE_PROVIDER must be "cloudflare" or "gemini", got "${config.imageProvider}".`);
  }
  if (config.imageProvider === 'cloudflare') {
    if (!config.cloudflareAccountId) missing.push('CLOUDFLARE_ACCOUNT_ID');
    if (!config.cloudflareApiToken) missing.push('CLOUDFLARE_API_TOKEN');
  }
  if (missing.length) {
    throw new Error(`Missing required settings: ${missing.join(', ')}. Copy .env.example to .env and fill them in.`);
  }
}
