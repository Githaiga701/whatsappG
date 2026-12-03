// Sends a prompt to whichever AI provider is set in .env (AI_PROVIDER).
import { config } from "./config.js";
import { askClaude } from "./claude.js";
import { askOpenAICompat } from "./openaiCompat.js";

/**
 * @param {{system:string, user:string, maxTokens:number, effort?:string, schema?:object,
 *          images?:{mediaType:string, data:string}[]}} opts   images = base64, for photos/stickers
 * @returns {Promise<{text:string, refused:boolean}>}
 */
export function askAI(opts) {
  return config.ai.provider === "claude" ? askClaude(opts) : askOpenAICompat(opts);
}

export const describeAI = () => `${config.ai.provider} / ${config.ai.model}`;

/** Pulls the first {...} JSON object out of a reply (works even if the model adds extra text). */
export function parseJson(text) {
  const clean = text.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```(?:json)?/g, "").trim();
  try {
    return JSON.parse(clean);
  } catch {
    const m = clean.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error("No JSON in reply");
  }
}
