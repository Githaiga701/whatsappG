// Learns from your existing WhatsApp chats while the bot runs, so you don't have to export them.
// It reads recent messages in each chat (through the same WhatsApp Web connection the bot uses),
// finds the places where someone said something and YOU replied, and saves those as examples in
// data/synced-pairs.jsonl. Media isn't downloaded here; it shows as "[photo]", "[voice note]" etc.
// Progress is remembered in data/sync-state.json, so each message is only learned once.

import fs from "node:fs";
import { config } from "./config.js";
import { mediaPlaceholder } from "./media.js";

const SESSION_GAP = 6 * 3600 * 1000; // >6h silence = new conversation
const CONTEXT_TURNS = 4;
const GROUP_REPLY_GAP = 5 * 60 * 1000; // in groups, only count it as a reply if you answered within 5 min
const TYPES = new Set(["chat", "ptt", "audio", "image", "sticker", "video", "document", "location", "vcard"]);

const loadState = () => {
  try {
    return JSON.parse(fs.readFileSync(config.syncStateFile, "utf8"));
  } catch {
    return {};
  }
};
const saveState = (st) => {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(config.syncStateFile, JSON.stringify(st));
};

/** Groups messages into turns: consecutive messages from the same person close together. */
function toTurns(msgs) {
  const turns = [];
  for (const m of msgs) {
    const last = turns[turns.length - 1];
    if (last && last.sender === m.sender && m.ts - last.end < 10 * 60 * 1000) {
      last.msgs.push(m);
      last.end = m.ts;
    } else {
      turns.push({ who: m.who, sender: m.sender, name: m.name, msgs: [m], start: m.ts, end: m.ts });
    }
  }
  return turns;
}

/**
 * @param {object} p
 * @param {import("whatsapp-web.js").Client} p.client
 * @param {import("./retrieval.js").HistoryIndex} p.history
 * @param {Set<string>} p.skipIds   message ids that must not be learned as your replies (sent by the bot)
 * @param {Set<string>} p.learnedIds  reply ids already learned (updated here)
 * @param {Set<string>} p.myIds     your own chat ids
 * @param {(…a)=>void} p.log
 * @returns {Promise<{chats:number, added:number}>}
 */
export async function syncHistory({ client, history, skipIds, learnedIds, myIds, log }) {
  const state = loadState();
  // Avoid duplicating exchanges that are already there from your exports
  const known = new Set(history.pairs.map((p) => `${p.reply}|${Math.round((p.ts || 0) / 60000)}`));

  const chats = (await client.getChats())
    .filter((c) => {
      const id = c.id._serialized;
      if (myIds.has(id) || id.endsWith("@broadcast") || id.endsWith("@newsletter") || id === "status@broadcast") return false;
      if (c.isGroup && !config.syncGroups) return false;
      return (c.timestamp || 0) * 1000 > (state[id] || 0); // something new since last time
    })
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, config.syncMaxChats);

  let added = 0, done = 0;
  for (const chat of chats) {
    const chatId = chat.id._serialized;
    const since = state[chatId] || 0;
    try {
      const raw = (await chat.fetchMessages({ limit: config.syncMessagesPerChat })).filter((m) => TYPES.has(m.type));
      const msgs = raw.map((m) => {
        const sender = m.fromMe ? "me" : m.author || m.from;
        return {
          id: m.id._serialized,
          who: m.fromMe ? "me" : "them",
          sender,
          name: m.fromMe ? "me" : m._data?.notifyName || (chat.isGroup ? "Someone" : chat.name),
          text: (m.type === "chat" ? m.body : mediaPlaceholder(m)).trim(),
          isText: m.type === "chat",
          ts: m.timestamp * 1000,
          byBot: m.fromMe && skipIds.has(m.id._serialized),
        };
      }).filter((m) => m.text);

      const turns = toTurns(msgs);
      for (let i = 0; i < turns.length; i++) {
        const t = turns[i];
        if (t.who !== "me" || t.end <= since) continue;
        if (t.msgs.some((m) => m.byBot)) continue; // the bot wrote this, not you
        const reply = t.msgs.filter((m) => m.isText).map((m) => m.text).join("\n");
        if (!reply.trim()) continue;
        const lastId = t.msgs[t.msgs.length - 1].id;
        if (learnedIds.has(lastId) || known.has(`${reply}|${Math.round(t.start / 60000)}`)) continue;

        const ctx = [];
        for (let j = i - 1; j >= 0 && ctx.length < CONTEXT_TURNS; j--) {
          if (turns[j + 1].start - turns[j].end > SESSION_GAP) break;
          ctx.unshift({ who: turns[j].who, name: turns[j].name, text: turns[j].msgs.map((m) => m.text).join("\n") });
        }
        if (!ctx.length || ctx[ctx.length - 1].who !== "them") continue; // only real replies
        if (chat.isGroup && t.start - turns[i - 1].end > GROUP_REPLY_GAP) continue;

        learnedIds.add(lastId);
        history.learn(
          {
            chat: chat.name || "",
            source: "whatsapp",
            group: !!chat.isGroup,
            synced: true,
            context: ctx,
            prompt: ctx.filter((x) => x.who === "them").slice(-2).map((x) => x.text).join("\n"),
            reply,
            ts: t.start,
            id: lastId,
          },
          config.syncedPairsFile
        );
        added++;
      }
      state[chatId] = Math.max(since, ...msgs.map((m) => m.ts), (chat.timestamp || 0) * 1000);
      saveState(state);
      done++;
    } catch (e) {
      log(`   couldn't read ${chat.name}: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 400)); // go easy on WhatsApp
  }
  return { chats: done, added };
}
