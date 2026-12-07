/**
 * Simple in-memory sliding-window rate limiter.
 * Each rule is { windowMs, max }. A request is allowed only if every rule allows it.
 * Memory is per process, which is fine for one bot instance.
 */
export class RateLimiter {
  constructor(rules, now = () => Date.now()) {
    this.rules = rules.filter((r) => r.max > 0);
    this.now = now;
    this.hits = new Map();
    this.longestWindow = Math.max(0, ...this.rules.map((r) => r.windowMs));
  }

  /** Like take(), but doesn't record anything. Use with record() to count only successful work. */
  check(key) {
    const res = this.take(key);
    if (res.ok) this.hits.get(key).pop();
    return res;
  }

  record(key) {
    const list = this.hits.get(key) || [];
    list.push(this.now());
    this.hits.set(key, list);
  }

  /** Returns { ok: true } or { ok: false, retryAfterMs } and records the hit only when allowed. */
  take(key) {
    const t = this.now();
    const list = (this.hits.get(key) || []).filter((ts) => t - ts < this.longestWindow);
    for (const rule of this.rules) {
      const inWindow = list.filter((ts) => t - ts < rule.windowMs);
      if (inWindow.length >= rule.max) {
        const retryAfterMs = rule.windowMs - (t - inWindow[0]);
        this.hits.set(key, list);
        return { ok: false, retryAfterMs };
      }
    }
    list.push(t);
    this.hits.set(key, list);
    return { ok: true };
  }
}

export function formatWait(ms) {
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.ceil(m / 60);
  return `${h} hour${h === 1 ? '' : 's'}`;
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
