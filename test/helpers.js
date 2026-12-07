import { createMemoryStore } from '../src/store/memoryStore.js';
import { createBotCore } from '../src/core/botCore.js';

export const user = { platform: 'telegram', userId: '42', chatId: '42', name: 'Test' };

export const testConfig = {
  defaultTimezone: 'Asia/Kolkata',
  historyLimit: 4,
  limits: { chatPerMinute: 3, chatPerDay: 100, imagePerHour: 2, imagePerDay: 10, maxPendingReminders: 3 },
};

export function setup({ gemini = {}, now = () => new Date('2026-12-07T10:00:00Z') } = {}) {
  const store = createMemoryStore();
  const calls = [];
  const fakeGemini = {
    async chat(args) {
      calls.push(args);
      return { text: `echo: ${args.message}` };
    },
    async generateImage() {
      return { image: { buffer: Buffer.from('png'), mimeType: 'image/png' }, text: '' };
    },
    ...gemini,
  };
  const logger = { error() {}, log() {} };
  const core = createBotCore({ store, gemini: fakeGemini, config: testConfig, now, logger });
  return { core, store, calls };
}
