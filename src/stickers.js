// Your sticker library. Stickers get added when:
//   - you send a sticker to your "Message yourself" chat (forward your favourites there), or
//   - you send a sticker to someone yourself (those are clearly ones you like).
// Each one is described once by the AI so the bot knows when it fits.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.js";
import { describeImage } from "./media.js";

const indexFile = path.join(config.stickersDir, "index.json");
let stickers = [];
try {
  if (fs.existsSync(indexFile)) stickers = JSON.parse(fs.readFileSync(indexFile, "utf8"));
} catch {}

const save = () => {
  fs.mkdirSync(config.stickersDir, { recursive: true });
  fs.writeFileSync(indexFile, JSON.stringify(stickers, null, 2));
};

export const listStickers = () => stickers;

/**
 * Adds a sticker (base64 webp) if it's new. Returns { sticker, isNew }.
 */
export async function addSticker(data, mimetype, source = "you") {
  const hash = crypto.createHash("sha1").update(data).digest("hex").slice(0, 12);
  const existing = stickers.find((s) => s.hash === hash);
  if (existing) {
    existing.uses = (existing.uses || 0) + 1;
    save();
    return { sticker: existing, isNew: false };
  }
  let description = "";
  try {
    description = await describeImage(data, mimetype || "image/webp", "sticker");
  } catch {}
  const id = `s${stickers.reduce((m, s) => Math.max(m, Number(s.id.slice(1)) || 0), 0) + 1}`;
  const file = `${hash}.webp`;
  fs.mkdirSync(config.stickersDir, { recursive: true });
  fs.writeFileSync(path.join(config.stickersDir, file), Buffer.from(data, "base64"));
  const sticker = { id, hash, file, mimetype: mimetype || "image/webp", description: description || "a sticker", source, uses: 1, added: new Date().toISOString() };
  stickers.push(sticker);
  save();
  return { sticker, isNew: true };
}

export function removeSticker(id) {
  const s = stickers.find((x) => x.id === id);
  if (!s) return false;
  stickers = stickers.filter((x) => x.id !== id);
  try { fs.unlinkSync(path.join(config.stickersDir, s.file)); } catch {}
  save();
  return true;
}

/** Base64 data for sending */
export function stickerData(id) {
  const s = stickers.find((x) => x.id === id);
  if (!s) return null;
  try {
    return { ...s, data: fs.readFileSync(path.join(config.stickersDir, s.file)).toString("base64") };
  } catch {
    return null;
  }
}

/** For the AI prompt: the most-used stickers first */
export function stickersForPrompt(max = 40) {
  return [...stickers]
    .sort((a, b) => (b.uses || 0) - (a.uses || 0))
    .slice(0, max)
    .map((s) => `${s.id}: ${s.description}`)
    .join("\n");
}
