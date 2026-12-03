// Lists the models your AI provider offers right now, so you can pick one for AI_MODEL.
//   npm run models            (uses AI_PROVIDER from .env)
//   npm run models -- free    (OpenRouter: only free models)

import { config } from "../src/config.js";

const { provider, baseUrl, apiKey } = config.ai;
const onlyFree = process.argv[2] === "free";

if (provider === "claude") {
  console.log(`Claude models (set CLAUDE_MODEL or AI_MODEL):
  claude-opus-5-5     best quality
  claude-sonnet-5-5   good, cheaper
  claude-haiku-5-5    fastest, cheapest
Full list: https://platform.claude.com/docs/en/about-claude/models/overview`);
  process.exit(0);
}

const headers = apiKey ? { authorization: `Bearer ${apiKey}` } : {};
let res;
try {
  res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, { headers, signal: AbortSignal.timeout(30_000) });
} catch (e) {
  console.error(`Can't reach ${baseUrl}: ${e.message}`);
  if (provider === "ollama") console.error("Is Ollama running? Start it with: ollama serve");
  process.exit(1);
}
if (!res.ok) {
  console.error(`${provider} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  if (res.status === 401 || res.status === 403) console.error("Check AI_API_KEY in .env.");
  process.exit(1);
}

let models = (await res.json()).data || [];
const isFree = (m) =>
  m.id.endsWith(":free") || (m.pricing && Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0);
if (provider === "openrouter" && onlyFree) models = models.filter(isFree);

models.sort((a, b) => a.id.localeCompare(b.id));
for (const m of models) {
  const id = provider === "gemini" ? m.id.replace(/^models\//, "") : m.id;
  const extra = [];
  if (provider === "openrouter" && isFree(m)) extra.push("FREE");
  if (m.context_length) extra.push(`${Math.round(m.context_length / 1000)}k context`);
  console.log(`  ${id}${extra.length ? "   (" + extra.join(", ") + ")" : ""}`);
}
console.log(`\n${models.length} models from ${provider}. Put the one you want in .env as AI_MODEL=...`);
if (provider === "openrouter" && !onlyFree) console.log("Tip: `npm run models -- free` shows only the free ones.");
