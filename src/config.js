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
  telegramToken: process.env.TELEGRAM_BOT_TOKEN || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  mongoUri: cleanMongoUri(process.env.MONGODB_URI),
  chatModel: process.env.GEMINI_CHAT_MODEL || 'gemini-3.8-flash',
  imageModel: process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image',
  defaultTimezone: process.env.DEFAULT_TIMEZONE || 'Asia/Kolkata',
  historyLimit: int('CHAT_HISTORY_LIMIT', 20),
  limits: {
    chatPerMinute: int('CHAT_LIMIT_PER_MINUTE', 10),
    chatPerDay: int('CHAT_LIMIT_PER_DAY', 200),
    imagePerHour: int('IMAGE_LIMIT_PER_HOUR', 3),
    imagePerDay: int('IMAGE_LIMIT_PER_DAY', 10),
    maxPendingReminders: int('MAX_PENDING_REMINDERS', 25),
  },
  port: int('PORT', 3000),
};

export function assertRequired() {
  const missing = [];
  if (!config.telegramToken) missing.push('TELEGRAM_BOT_TOKEN');
  if (!config.geminiApiKey) missing.push('GEMINI_API_KEY');
  if (config.mongoUri && !/^mongodb(\+srv)?:\/\//.test(config.mongoUri)) {
    throw new Error(
      `MONGODB_URI in .env must start with mongodb+srv:// or mongodb://, but it starts with "${config.mongoUri.slice(0, 12)}...". `
      + 'Check that the line looks like MONGODB_URI=mongodb+srv://... with nothing else before the link.',
    );
  }
  if (missing.length) {
    throw new Error(`Missing required settings: ${missing.join(', ')}. Copy .env.example to .env and fill them in.`);
  }
}
