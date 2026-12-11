// Short private notes about each person the bot talks to, updated after each conversation:
// who they are to you, what's going on with them, plans, inside jokes, and what "you" told them.
// Stored in data/people/<chat>.json. You can read or clear them with /notes and /forget.

import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { askAI } from "./ai.js";

const fileFor = (chatId) => path.join(config.peopleDir, chatId.replace(/[^\w.-]/g, "_") + ".json");

export function getMemory(chatId) {
  try {
    return JSON.parse(fs.readFileSync(fileFor(chatId), "utf8"));
  } catch {
    return null;
  }
}

export function forgetMemory(chatId) {
  try {
    fs.unlinkSync(fileFor(chatId));
    return true;
  } catch {
    return false;
  }
}

/** All saved people (for /notes without a number) */
export function listMemories() {
  if (!fs.existsSync(config.peopleDir)) return [];
  return fs
    .readdirSync(config.peopleDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(config.peopleDir, f), "utf8"));
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/**
 * Updates the notes with messages newer than the last update.
 * @param {string} chatId
 * @param {string} name
 * @param {string} myName
 * @param {{who:'me'|'them', text:string, ts:number}[]} messages  oldest first (ts in ms)
 * @param {string} [phone]  their number, so /notes 07... can find them
 * @returns {Promise<boolean>} true if notes were updated
 */
export async function updateMemory(chatId, name, myName, messages, phone = "") {
  const old = getMemory(chatId);
  const fresh = messages.filter((m) => m.ts > (old?.lastMessageTs || 0));
  if (fresh.length < 3) return false;

  const convo = fresh
    .map((m) => `[${new Date(m.ts).toLocaleString("en-KE", { timeZone: config.timezone, weekday: "short", hour: "2-digit", minute: "2-digit" })}] ${m.who === "me" ? myName : name}: ${m.text}`)
    .join("\n");

  const { text, refused } = await askAI({
    system: "You keep short, accurate private notes that help someone remember their conversations with friends.",
    user: `These are ${myName}'s private notes about ${name}, plus their latest WhatsApp conversation. Update the notes.

Keep notes that are still true, change what has changed, drop what's finished or outdated, and add anything new worth remembering. Cover only what the chats actually show:
- Who ${name} is to ${myName} (friend, family, someone they're flirting with or dating, colleague...) and the usual vibe between them
- What's going on in ${name}'s life right now (work, school, travel, health, mood)
- Plans, promises, or things ${myName} said they'd do, with dates if given
- Things ${myName} has told ${name} (so future replies stay consistent)
- Inside jokes, nicknames, likes and dislikes

Write at most 12 short bullet points, under 180 words, most important first. Plain bullets only, no headings. Today is ${new Date().toLocaleDateString("en-KE", { timeZone: config.timezone, weekday: "long", day: "numeric", month: "long" })}.

<current_notes>
${old?.notes || "(none yet)"}
</current_notes>

<latest_conversation>
${convo}
</latest_conversation>`,
    maxTokens: 1500,
    effort: "low",
  });
  if (refused || !text.trim()) return false;

  fs.mkdirSync(config.peopleDir, { recursive: true });
  fs.writeFileSync(
    fileFor(chatId),
    JSON.stringify(
      { chatId, name, phone: phone || old?.phone || "", fromYou: old?.fromYou || [], notes: text.trim(), updated: new Date().toISOString(), lastMessageTs: fresh[fresh.length - 1].ts },
      null,
      2
    )
  );
  return true;
}

/** Adds something you told the bot (e.g. an answer to its question). Kept separately so note updates never drop it. */
export function addNote(chatId, name, note, phone = "") {
  const old = getMemory(chatId);
  fs.mkdirSync(config.peopleDir, { recursive: true });
  fs.writeFileSync(
    fileFor(chatId),
    JSON.stringify(
      {
        chatId,
        name: old?.name || name,
        phone: phone || old?.phone || "",
        fromYou: [...(old?.fromYou || []), note.trim().replace(/\n+/g, " ")].slice(-30),
        notes: old?.notes || "",
        updated: new Date().toISOString(),
        lastMessageTs: old?.lastMessageTs || 0,
      },
      null,
      2
    )
  );
}

/** Everything known about a person, for the reply prompt and /notes */
export function notesText(mem) {
  if (!mem) return "";
  const yours = (mem.fromYou || []).map((n) => `- ${n}`).join("\n");
  return [yours && `What ${config.myName || "the owner"} told you directly:\n${yours}`, mem.notes].filter(Boolean).join("\n\n");
}
