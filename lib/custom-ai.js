'use strict';

/**
 * Any OpenAI-compatible chat endpoint, configured only through .env
 * (AI_BASE_URL, AI_API_KEY, AI_MODEL). Tried first by search.js; OpenRouter
 * and Cloudflare stay behind it.
 */

const config = require('../config');

const isConfigured = () => Boolean(config.AI_BASE_URL && config.AI_API_KEY);

/** @returns {Promise<string>} the model's raw text response */
async function generateText(prompt) {
  if (!isConfigured()) throw new Error('AI_BASE_URL / AI_API_KEY not set');
  const res = await fetch(`${config.AI_BASE_URL.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(30000),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.AI_API_KEY}` },
    body: JSON.stringify({ model: config.AI_MODEL, stream: false, temperature: 0.2, messages: [{ role: 'user', content: prompt }] })
  });
  if (!res.ok) throw new Error(`AI provider ${res.status} ${res.statusText}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const data = await res.json();
  return String(data?.choices?.[0]?.message?.content ?? '').trim();
}

module.exports = { generateText, isConfigured };
