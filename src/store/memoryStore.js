import { randomUUID } from 'node:crypto';

/**
 * In-memory store. Used by the tests, and for trying the bot locally without MongoDB.
 * Everything is lost when the process stops.
 */
export function createMemoryStore() {
  const conversations = new Map();
  const reminders = new Map();
  const lastSeen = new Map();

  return {
    kind: 'memory',
    async close() {},

    conversations: {
      async get(userKey) {
        return [...(conversations.get(userKey) || [])];
      },
      async append(userKey, messages, limit) {
        const list = [...(conversations.get(userKey) || []), ...messages];
        conversations.set(userKey, limit > 0 ? list.slice(-limit) : []);
      },
      async clear(userKey) {
        conversations.delete(userKey);
      },
    },

    // When each user last wrote to the bot. WhatsApp needs this for its 24-hour reply window.
    contacts: {
      async touch(userKey, at) {
        lastSeen.set(userKey, at);
      },
      async lastSeen(userKey) {
        return lastSeen.get(userKey) || null;
      },
    },

    reminders: {
      async create({ userKey, platform, chatId, text, remindAt }) {
        const doc = { id: randomUUID(), userKey, platform, chatId, text, remindAt, status: 'pending', attempts: 0, createdAt: new Date() };
        reminders.set(doc.id, doc);
        return { ...doc };
      },
      async listPending(userKey) {
        return [...reminders.values()]
          .filter((r) => r.userKey === userKey && r.status === 'pending')
          .sort((a, b) => a.remindAt - b.remindAt)
          .map((r) => ({ ...r }));
      },
      async countPending(userKey) {
        return (await this.listPending(userKey)).length;
      },
      async cancel(userKey, id) {
        const r = reminders.get(id);
        if (!r || r.userKey !== userKey || r.status !== 'pending') return false;
        r.status = 'cancelled';
        return true;
      },
      async claimDue(now, limit, platforms) {
        const due = [...reminders.values()]
          .filter((r) => r.status === 'pending' && r.remindAt <= now && (!platforms || platforms.includes(r.platform)))
          .sort((a, b) => a.remindAt - b.remindAt)
          .slice(0, limit);
        for (const r of due) {
          r.status = 'sending';
          r.claimedAt = now;
        }
        return due.map((r) => ({ ...r }));
      },
      async markSent(id) {
        const r = reminders.get(id);
        if (r) Object.assign(r, { status: 'sent', sentAt: new Date() });
      },
      async markFailed(id, error, maxAttempts) {
        const r = reminders.get(id);
        if (!r) return;
        r.attempts += 1;
        r.lastError = String(error).slice(0, 500);
        r.status = r.attempts >= maxAttempts ? 'failed' : 'pending';
      },
      async releaseStuck(olderThan) {
        for (const r of reminders.values()) {
          if (r.status === 'sending' && r.claimedAt < olderThan) r.status = 'pending';
        }
      },
    },
  };
}
