/**
 * Tries chat providers in order (for example Gemini, then Cloudflare) and uses the
 * first one that answers. A provider that runs out of quota or breaks is skipped for
 * a while, so users don't wait for it to fail on every message.
 */
export function createChatRouter({ providers, logger = console, now = () => Date.now(), quotaCooldownMs = 10 * 60_000, errorCooldownMs = 60_000 }) {
  const skipUntil = new Map();

  function cooldownFor(err) {
    const status = err?.status ?? err?.code;
    if ([401, 403, 404, 429].includes(status)) return quotaCooldownMs;
    if (status === 'timeout' || err?.name === 'TimeoutError' || err?.name === 'AbortError' || status >= 500) return errorCooldownMs;
    return 0; // e.g. a 400 caused by this particular message: don't punish the provider
  }

  async function run(method, args) {
    const usable = providers.filter((p) => typeof p.client[method] === 'function');
    const available = usable.filter((p) => (skipUntil.get(p.name) || 0) <= now());
    const order = available.length ? available : usable; // if all are cooling down, try them all anyway
    let lastError;
    for (const p of order) {
      try {
        const result = await p.client[method](args);
        skipUntil.delete(p.name);
        return { ...result, provider: p.name };
      } catch (err) {
        lastError = err;
        const wait = cooldownFor(err);
        if (wait) skipUntil.set(p.name, now() + wait);
        if (order.length > 1) logger.error(`[chat] ${p.name} failed (${err?.status ?? err?.name ?? 'error'}), trying the next provider`);
      }
    }
    throw Object.assign(lastError || new Error('No chat provider available'), { allProvidersFailed: true });
  }

  return {
    chat: (args) => run('chat', args),
    find: (args) => run('find', args),
  };
}
