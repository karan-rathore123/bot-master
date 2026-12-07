import { GoogleGenAI } from '@google/genai';

/**
 * Thin wrapper around the Gemini SDK so the rest of the code (and the tests)
 * only depend on a few functions: chat(), find() and generateImage().
 *
 * Two things matter for the free tier:
 * - The SDK retries 429 (quota) errors up to 5 times with waits of up to a minute,
 *   which looks like the bot hanging. We only retry real server hiccups (5xx), once.
 * - Some models have no free quota. If the chosen chat model answers 404, 429 or 503,
 *   we try the next model in the list and remember the first one that works.
 */
export const DEFAULT_CHAT_FALLBACKS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

export function createGeminiClient({ apiKey, chatModel, fallbackModels = DEFAULT_CHAT_FALLBACKS, imageModel, timeoutMs = 30_000, logger = console, ai: injectedAi }) {
  const ai = injectedAi || new GoogleGenAI({
    apiKey,
    httpOptions: { retryOptions: { attempts: 2, httpStatusCodes: [500, 502, 503, 504] } },
  });
  const chatModels = [...new Set([chatModel, ...fallbackModels].filter(Boolean))];
  let workingModel = null;

  async function generateText({ contents, config }) {
    const order = workingModel ? [workingModel, ...chatModels.filter((m) => m !== workingModel)] : chatModels;
    let lastError;
    for (const model of order) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: { ...config, abortSignal: AbortSignal.timeout(timeoutMs) },
        });
        if (workingModel !== model) {
          if (model !== chatModel) logger.log?.(`[gemini] using model ${model} (${chatModel} is not available for this key)`);
          workingModel = model;
        }
        return response;
      } catch (err) {
        lastError = err;
        const status = err?.status ?? err?.code;
        logger.error(`[gemini] ${model} failed: ${describeGeminiError(err)}`);
        if (status === 404 || status === 429 || status === 503) {
          if (workingModel === model) workingModel = null;
          continue; // try the next model
        }
        throw err;
      }
    }
    throw lastError;
  }

  return {
    name: 'gemini',
    async chat({ systemInstruction, history, message }) {
      const contents = [
        ...history.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
        { role: 'user', parts: [{ text: message }] },
      ];
      const response = await generateText({ contents, config: { systemInstruction } });
      return { text: response.text || '', blockReason: response.promptFeedback?.blockReason };
    },

    /** Answers a question using Google Search results. Returns { text, sources: [{ title, uri }] }. */
    async find({ query, systemInstruction }) {
      const response = await generateText({
        contents: query,
        config: { systemInstruction, tools: [{ googleSearch: {} }] },
      });
      const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const sources = [];
      for (const c of chunks) {
        if (c.web?.uri && !sources.some((s) => s.title === c.web.title)) sources.push({ title: c.web.title || c.web.uri, uri: c.web.uri });
      }
      return { text: response.text || '', sources };
    },

    async generateImage({ prompt }) {
      const response = await ai.models.generateContent({
        model: imageModel,
        contents: prompt,
        config: { responseModalities: ['TEXT', 'IMAGE'], abortSignal: AbortSignal.timeout(timeoutMs) },
      });
      return extractImage(response);
    },
  };
}

/** Pulls the first image (and any text) out of a Gemini response. Exported for tests. */
export function extractImage(response) {
  const parts = response?.candidates?.[0]?.content?.parts || [];
  let image = null;
  const texts = [];
  for (const part of parts) {
    if (part.inlineData?.data && !image) {
      image = { buffer: Buffer.from(part.inlineData.data, 'base64'), mimeType: part.inlineData.mimeType || 'image/png' };
    } else if (part.text && !part.thought) {
      texts.push(part.text);
    }
  }
  return {
    image,
    text: texts.join('\n').trim(),
    blockReason: response?.promptFeedback?.blockReason || response?.candidates?.[0]?.finishReason,
  };
}

/** Short description of an SDK error for the server log (never shown to users). */
export function describeGeminiError(err) {
  const status = err?.status ?? err?.code ?? 'no status';
  return `${status}: ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 600)}`;
}

/** Turns SDK errors into a short message that is safe to show to users. */
export function friendlyGeminiError(err, { feature = 'chat' } = {}) {
  const status = err?.status ?? err?.code;
  const message = String(err?.message || '');
  if (status === 'timeout' || err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return feature === 'image'
      ? 'Making the image took too long. Please try again.'
      : 'The AI took too long to answer. Please try again.';
  }
  if (status === 429) {
    // "limit: 0" means this API key has no free quota at all for the model (common for image models).
    if (/limit:\s*0\b/.test(message)) {
      return feature === 'image'
        ? 'Image generation is not included in the free Gemini API tier. The bot owner needs to turn on billing, or switch IMAGE_PROVIDER to cloudflare.'
        : 'This AI model is not available on the free Gemini API tier. The bot owner needs to turn on billing or pick another model.';
    }
    return feature === 'image'
      ? 'The image service is busy or today’s free image quota is used up. Please try again later.'
      : 'The AI service is busy or the daily quota is used up. Please try again in a little while.';
  }
  if (status === 404) return 'The AI model set for this bot was not found. The bot owner needs to check the model name in the settings.';
  if (status === 400) return "The AI couldn't handle that request. Try rephrasing it.";
  if (status === 401 || status === 403) return 'The bot’s AI key is not working right now. The bot owner needs to check it.';
  if (status >= 500) return 'The AI service is having trouble right now. Please try again in a minute.';
  return 'Something went wrong while talking to the AI. Please try again.';
}
