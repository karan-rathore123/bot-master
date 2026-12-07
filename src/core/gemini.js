import { GoogleGenAI } from '@google/genai';

/**
 * Thin wrapper around the Gemini SDK so the rest of the code (and the tests)
 * only depend on two functions: chat() and generateImage().
 */
export function createGeminiClient({ apiKey, chatModel, imageModel, timeoutMs = 60_000 }) {
  const ai = new GoogleGenAI({ apiKey });

  return {
    async chat({ systemInstruction, history, message }) {
      const contents = [
        ...history.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
        { role: 'user', parts: [{ text: message }] },
      ];
      const response = await ai.models.generateContent({
        model: chatModel,
        contents,
        config: { systemInstruction, abortSignal: AbortSignal.timeout(timeoutMs) },
      });
      return { text: response.text || '', blockReason: response.promptFeedback?.blockReason };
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
