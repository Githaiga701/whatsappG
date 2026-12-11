// Turns voice notes, photos, stickers and videos into text the AI can read,
// e.g. "[voice note] niko njiani nakuja" or "[photo: her in a red dress at a wedding]".
// Results are cached per message, so each item is only transcribed/described once.

import fs from "node:fs";
import { config } from "./config.js";
import { askAI } from "./ai.js";
import { transcribe, canTranscribe } from "./transcribe.js";

let cache = {};
try {
  if (fs.existsSync(config.mediaCacheFile)) cache = JSON.parse(fs.readFileSync(config.mediaCacheFile, "utf8"));
} catch {}
let saveTimer = null;
function remember(id, text) {
  cache[id] = text;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    // keep the newest 3000 entries
    const keys = Object.keys(cache);
    if (keys.length > 3000) for (const k of keys.slice(0, keys.length - 3000)) delete cache[k];
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(config.mediaCacheFile, JSON.stringify(cache));
  }, 2000);
}

// The bot sets this so you hear about problems (e.g. a wrong transcription key) in Message yourself
let onError = () => {};
export const setMediaErrorHandler = (fn) => (onError = fn);

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_IMAGE_B64 = 6_500_000; // ~4.8 MB file

/** Ask the AI to describe an image in one line. */
export async function describeImage(data, mimetype, kind = "photo") {
  const mediaType = mimetype.split(";")[0];
  if (!IMAGE_TYPES.includes(mediaType) || data.length > MAX_IMAGE_B64) return "";
  const prompt =
    kind === "sticker"
      ? "This is a WhatsApp sticker. In under 15 words, say what it shows and what it means or the emotion it expresses (e.g. 'cat crying with laughter - lol, that's hilarious'). Include any text on it."
      : "Describe this WhatsApp photo in one or two short sentences for someone who can't see it: who/what is in it, the setting, and anything notable (outfit, food, place, text on screen, a meme's joke). Be factual and specific.";
  const { text } = await askAI({
    system: "You describe images briefly and accurately.",
    user: prompt,
    maxTokens: 400,
    effort: "low",
    images: [{ mediaType, data }],
  });
  return text.trim().replace(/\s+/g, " ");
}

const LABELS = { ptt: "voice note", audio: "audio", image: "photo", sticker: "sticker", video: "video", document: "document", location: "location", vcard: "contact card" };

/** Short placeholder for media we won't process, e.g. "[photo]" */
export function mediaPlaceholder(msg) {
  const label = LABELS[msg.type] || msg.type;
  return `[${label}${msg.body && msg.type !== "chat" && msg.type !== "ptt" ? `, caption: "${msg.body}"` : ""}]`;
}

/**
 * Text version of any message. Media is downloaded and processed only when `process` is true
 * (we do this for new incoming messages and the last few in a chat, not whole histories).
 */
export async function messageText(msg, { process = false } = {}) {
  if (msg.type === "chat") return msg.body;
  const id = msg.id?._serialized;
  if (id && cache[id]) return cache[id];
  if (!process || !msg.hasMedia || !["ptt", "audio", "image", "sticker"].includes(msg.type)) return mediaPlaceholder(msg);

  let out = mediaPlaceholder(msg);
  try {
    const media = await msg.downloadMedia();
    if (!media?.data) return out;
    if (msg.type === "ptt" || msg.type === "audio") {
      if (!canTranscribe()) return out;
      const words = await transcribe(media.data, media.mimetype);
      out = words ? `[${LABELS[msg.type]}] ${words}` : `[${LABELS[msg.type]}, nothing audible]`;
    } else if (config.seeImages) {
      const desc = await describeImage(media.data, media.mimetype, msg.type);
      if (desc) out = `[${LABELS[msg.type]}: ${desc}${msg.body && msg.type === "image" ? ` | caption: "${msg.body}"` : ""}]`;
    }
  } catch (e) {
    console.log(`   couldn't process ${LABELS[msg.type] || msg.type}: ${e.message}`);
    onError(LABELS[msg.type] || msg.type, e.message);
    return out; // don't cache failures, try again next time
  }
  if (id) remember(id, out);
  return out;
}
