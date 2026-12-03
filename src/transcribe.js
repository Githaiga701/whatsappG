// Turns voice notes into text using an OpenAI-style transcription API
// (Groq's Whisper is free and handles Kiswahili and English; OpenAI's works too).

import { config } from "./config.js";

const t = config.transcribe;
export const canTranscribe = () => t.provider !== "off" && !!t.baseUrl && !!t.model && !!t.apiKey;

/**
 * @param {string} base64  audio data (WhatsApp voice notes are ogg/opus)
 * @param {string} mimetype
 * @returns {Promise<string>} the text
 */
export async function transcribe(base64, mimetype = "audio/ogg") {
  if (!canTranscribe()) throw new Error("Voice-note transcription isn't set up (TRANSCRIBE_API_KEY in .env)");
  const ext = mimetype.includes("mpeg") ? "mp3" : mimetype.includes("mp4") || mimetype.includes("m4a") ? "m4a" : "ogg";
  const form = new FormData();
  form.append("file", new Blob([Buffer.from(base64, "base64")], { type: mimetype.split(";")[0] }), `voice.${ext}`);
  form.append("model", t.model);
  // A hint helps Whisper with Kenyan code-switching
  form.append("prompt", "WhatsApp voice note in English, Kiswahili and Sheng. Niaje, sasa, poa, msee.");
  form.append("response_format", "json");

  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(`${t.baseUrl.replace(/\/$/, "")}/audio/transcriptions`, {
      method: "POST",
      headers: { authorization: `Bearer ${t.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(120_000),
    });
    if (res.ok) return ((await res.json()).text || "").trim();
    const err = (await res.text()).slice(0, 300);
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 4000 * attempt));
      continue;
    }
    throw new Error(`Transcription failed (${t.provider} ${res.status}): ${err}`);
  }
}
