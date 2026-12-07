/**
 * Image generation through Cloudflare Workers AI (REST API).
 * Default model FLUX.1 schnell, which fits in Cloudflare's free daily allowance.
 * Docs: https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/
 */
export function createCloudflareImageClient({ accountId, apiToken, model, steps = 4, fetchImpl = globalThis.fetch, timeoutMs = 60_000 }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;

  return {
    async generateImage({ prompt }) {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.slice(0, 2048), steps }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      let body = null;
      try {
        body = await res.json();
      } catch {
        // non-JSON body; handled below
      }

      if (!res.ok || body?.success === false) {
        const detail = body?.errors?.map((e) => `${e.code ?? ''} ${e.message ?? ''}`.trim()).join('; ') || res.statusText;
        const err = new Error(`Cloudflare Workers AI ${res.status}: ${detail}`);
        err.status = res.ok ? 400 : res.status;
        throw err;
      }

      const b64 = body?.result?.image ?? body?.image;
      if (!b64) return { image: null, text: '' };
      return { image: { buffer: Buffer.from(b64, 'base64'), mimeType: 'image/jpeg' }, text: '' };
    },
  };
}
