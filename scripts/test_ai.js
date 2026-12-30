'use strict';
// Live check of the .env AI provider with the real search prompt. Prints no secrets.
const ai = require('../lib/custom-ai');
const { buildPrompt, parseResponse } = require('../search');

(async () => {
  const t0 = Date.now();
  const items = parseResponse(await ai.generateText(buildPrompt(process.argv[2] || 'best action movies in 2009')));
  console.log(`${items.length} titles in ${((Date.now() - t0) / 1000).toFixed(1)}s:`, items.slice(0, 8).map(i => `${i.title} (${i.year})`).join(' ; '));
  process.exit(items.length ? 0 : 1);
})().catch(err => { console.error(err.message); process.exit(1); });
