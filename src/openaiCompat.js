// Talks to any provider with an OpenAI-style "chat completions" API:
// OpenRouter (has free models), Google Gemini (free tier), Groq (free tier),
// Ollama (runs models on your own machine), OpenAI, and others.

import { config } from "./config.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let useJsonMode = true; // turned off automatically if the model doesn't support it

async function post(body) {
  const headers = { "content-type": "application/json" };
  if (config.ai.apiKey) headers.authorization = `Bearer ${config.ai.apiKey}`;
  if (config.ai.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://github.com/whatsapp-twin-bot";
    headers["X-Title"] = "WhatsApp twin bot";
  }
  return fetch(`${config.ai.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
}

/** Returns { text, refused }. */
export async function askOpenAICompat({ system, user, maxTokens, schema, images }) {
  if (!config.ai.model) throw new Error(`Set AI_MODEL in .env (the model name from ${config.ai.provider}).`);

  for (let attempt = 1; attempt <= 4; attempt++) {
    const body = {
      model: config.ai.model,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: system },
        {
          role: "user",
          content: images?.length
            ? [
                ...images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mediaType};base64,${i.data}` } })),
                { type: "text", text: user },
              ]
            : user,
        },
      ],
    };
    if (schema && useJsonMode) body.response_format = { type: "json_object" };

    let res;
    try {
      res = await post(body);
    } catch (e) {
      if (attempt === 4) throw new Error(`Can't reach ${config.ai.baseUrl}: ${e.message}`);
      await sleep(2000 * attempt);
      continue;
    }

    if (res.ok) {
      const data = await res.json();
      const choice = data.choices?.[0];
      let text = choice?.message?.content || "";
      if (Array.isArray(text)) text = text.map((p) => p.text || "").join("");
      text = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim(); // reasoning models
      if (!text && choice?.finish_reason === "content_filter") return { text: "", refused: true };
      return { text, refused: false };
    }

    const errText = (await res.text()).slice(0, 400);
    if (res.status === 400 && body.response_format) {
      useJsonMode = false; // model doesn't support JSON mode - ask nicely in the prompt instead
      console.log(`[ai] ${config.ai.model}: JSON mode not supported, continuing without it.`);
      attempt--;
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new Error(`${config.ai.provider} rejected the API key (AI_API_KEY): ${errText}`);
    if (res.status === 404) throw new Error(`${config.ai.provider} doesn't know model "${config.ai.model}" (AI_MODEL): ${errText}`);
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      // Free tiers are rate-limited: wait and try again
      const wait = Number(res.headers.get("retry-after")) * 1000 || 5000 * attempt;
      console.log(`[ai] ${res.status} from ${config.ai.provider}, retrying in ${Math.round(wait / 1000)}s...`);
      await sleep(Math.min(wait, 60_000));
      continue;
    }
    throw new Error(`${config.ai.provider} error ${res.status}: ${errText}`);
  }
}
