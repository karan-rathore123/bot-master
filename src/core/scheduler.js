/**
 * Checks for due reminders every few seconds and hands each one to the sender
 * for its platform. `senders` maps a platform name to async (chatId, text) => void.
 */
export function createScheduler({ store, senders, intervalMs = 15_000, maxAttempts = 3, logger = console, now = () => new Date() }) {
  let timer = null;
  let running = false;

  async function tick() {
    if (running) return; // don't overlap if a tick is slow
    running = true;
    try {
      const t = now();
      // If the bot crashed while sending, put those reminders back in the queue after 5 minutes.
      await store.reminders.releaseStuck(new Date(t.getTime() - 5 * 60_000));
      const due = await store.reminders.claimDue(t, 50);
      for (const r of due) {
        const send = senders[r.platform];
        try {
          if (!send) throw new Error(`No sender for platform "${r.platform}"`);
          await send(r.chatId, `⏰ Reminder: ${r.text}`);
          await store.reminders.markSent(r.id);
        } catch (err) {
          logger.error(`[scheduler] reminder ${r.id} failed:`, err?.message || err);
          await store.reminders.markFailed(r.id, err?.message || err, maxAttempts);
        }
      }
    } catch (err) {
      logger.error('[scheduler] tick failed:', err?.message || err);
    } finally {
      running = false;
    }
  }

  return {
    tick,
    start() {
      if (!timer) {
        timer = setInterval(tick, intervalMs);
        tick();
      }
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
  };
}
