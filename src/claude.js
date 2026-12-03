// One place that talks to the Claude API, so any Claude model works.
//
// Newer models get the extras (effort setting, automatic fallback if a request is declined).
// If the chosen model doesn't support one of those, we drop it and try again, then
// remember what worked so later calls go straight through.

import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";

const client = new Anthropic();

// Models that accept server-side fallbacks ("default" mode)
const supportsFallbacks = (model) => /^claude-(opus-5|fable-5|mythos-5|sonnet-5-5)/.test(model);

let level = 0; // 0 = all extras, 1 = no effort/fallbacks, 2 = also no JSON schema

function build({ system, user, maxTokens, effort, schema, images }, lvl) {
  const content = images?.length
    ? [
        ...images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mediaType, data: i.data } })),
        { type: "text", text: user },
      ]
    : user;
  const params = {
    model: config.model,
    max_tokens: maxTokens,
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content }],
  };
  const output = {};
  if (lvl === 0 && effort) output.effort = effort;
  if (lvl <= 1 && schema) output.format = { type: "json_schema", schema };
  if (Object.keys(output).length) params.output_config = output;
  if (lvl === 0 && supportsFallbacks(config.model)) {
    params.betas = ["server-side-fallback-2026-07-01"];
    params.fallbacks = "default";
  }
  return params;
}

/** Returns { text, refused }. */
export async function askClaude(opts) {
  for (let lvl = level; lvl <= 2; lvl++) {
    try {
      const res = await client.beta.messages.create(build(opts, lvl));
      if (lvl !== level) {
        console.log(`[claude] ${config.model}: using simpler request settings (level ${lvl}).`);
        level = lvl;
      }
      if (res.stop_reason === "refusal") return { text: "", refused: true };
      const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      return { text, refused: false };
    } catch (e) {
      // 400 = this model doesn't accept one of the options: retry with fewer extras.
      // (Not for image requests: there a 400 usually means the image itself was unreadable.)
      if (e instanceof Anthropic.BadRequestError && lvl < 2 && !opts.images?.length) continue;
      if (e instanceof Anthropic.NotFoundError) throw new Error(`Model "${config.model}" not found. Check CLAUDE_MODEL in .env.`);
      if (e instanceof Anthropic.AuthenticationError) throw new Error("Claude API key is missing or invalid. Check ANTHROPIC_API_KEY in .env.");
      throw e;
    }
  }
}
