/**
 * Chat through Cloudflare Workers AI (REST API), used when Gemini is unavailable.
 * Default model: Llama 3.3 70B (fast), which runs on Cloudflare's free daily allowance.
 */
export function createCloudflareTextClient({ accountId, apiToken, model, maxTokens = 1024, fetchImpl = globalThis.fetch, timeoutMs = 60_000 }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;

  return {
    name: 'cloudflare',
    async chat({ systemInstruction, history, message }) {
      const messages = [
        ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
        ...history.map((m) => ({ role: m.role === 'model' ? 'assistant' : 'user', content: m.text })),
        { role: 'user', content: message },
      ];
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages, max_tokens: maxTokens }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      let body = null;
      try {
        body = await res.json();
      } catch {
        // handled below
      }
      if (!res.ok || body?.success === false) {
        const detail = body?.errors?.map((e) => `${e.code ?? ''} ${e.message ?? ''}`.trim()).join('; ') || res.statusText;
        const err = new Error(`Cloudflare Workers AI ${res.status}: ${detail}`);
        err.status = res.ok ? 400 : res.status;
        throw err;
      }
      const result = body?.result ?? body;
      const text = typeof result?.response === 'string'
        ? result.response
        : result?.choices?.[0]?.message?.content || '';
      return { text: text.trim() };
    },
  };
}
