/**
 * Free lookups on Wikipedia (no API key). Used by /find to get a photo
 * and, if the AI search is unavailable, a short description.
 * Wikimedia asks API users to send a descriptive User-Agent.
 */
const USER_AGENT = 'BotMaster/1.0 (Telegram chat bot; https://github.com/karan-rathore123/bot-master)';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export function createWikipediaClient({ fetchImpl = globalThis.fetch, lang = 'en', timeoutMs = 15_000 } = {}) {
  const headers = { 'User-Agent': USER_AGENT, 'Api-User-Agent': USER_AGENT };

  return {
    /** Best matching article: { title, extract, pageUrl, imageUrl } or null. */
    async lookup(query) {
      const params = new URLSearchParams({
        action: 'query',
        format: 'json',
        formatversion: '2',
        generator: 'search',
        gsrsearch: query,
        gsrlimit: '1',
        prop: 'pageimages|extracts|info',
        inprop: 'url',
        piprop: 'thumbnail',
        pithumbsize: '1024',
        exintro: '1',
        explaintext: '1',
        exsentences: '5',
        redirects: '1',
      });
      const res = await fetchImpl(`https://${lang}.wikipedia.org/w/api.php?${params}`, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`Wikipedia search ${res.status}`);
      const body = await res.json();
      const page = body?.query?.pages?.[0];
      if (!page || page.missing) return null;
      return {
        title: page.title,
        extract: (page.extract || '').trim(),
        pageUrl: page.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replaceAll(' ', '_'))}`,
        imageUrl: page.thumbnail?.source || null,
      };
    },

    /** Downloads an image: { buffer, mimeType } or null if it isn't a usable image. */
    async downloadImage(url) {
      const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      const type = (res.headers.get('content-type') || '').split(';')[0].trim();
      if (!res.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;
      const buffer = Buffer.from(await res.arrayBuffer());
      if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) return null;
      return { buffer, mimeType: type };
    },
  };
}
