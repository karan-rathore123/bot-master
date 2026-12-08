/**
 * Checks for due reminders every few seconds and hands each one to the sender
 * for its platform. `senders` maps a platform name to async (chatId, text) => void.
 */
export function createScheduler({ store, senders, intervalMs = 15_000, maxAttempts = 3, logger = console, now = () => new Date() }) {
  let timer = null;
  let running = false;
  const warnedNoSender = new Set();

  async function tick() {
    if (running) return; // don't overlap if a tick is slow
    running = true;
    try {
      const t = now();
      // If the bot crashed while sending, put those reminders back in the queue after 5 minutes.
      await store.reminders.releaseStuck(new Date(t.getTime() - 5 * 60_000));
      // Only take reminders for the apps this copy of the bot is connected to.
      const platforms = Object.keys(senders);
      if (!platforms.length) return;
      const due = await store.reminders.claimDue(t, 50, platforms);
      for (const r of due) {
        const send = senders[r.platform];
        if (!send) {
          // That app isn't connected right now. Leave the reminder claimed; releaseStuck puts it
          // back in the queue after 5 minutes, so it is sent once the app is back.
          if (!warnedNoSender.has(r.platform)) {
            warnedNoSender.add(r.platform);
            logger.error(`[scheduler] ${r.platform} is not connected, so its reminders wait until it is.`);
          }
          continue;
        }
        try {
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
