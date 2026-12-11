// The WhatsApp side: logs in as a linked device on your number, watches incoming
// messages, and replies in your voice.
//
// It also:
//   - understands voice notes, photos and stickers (turned into text for the AI)
//   - learns from replies you type yourself, as you go
//   - keeps short notes about each person so it stays consistent
//   - sends stickers from your saved library (forward stickers to "Message yourself" to save them)
//
// Control it from your phone by sending commands to yourself ("Message yourself" chat). /help lists them.

import fs from "node:fs";
import pkg from "whatsapp-web.js";
import qrcode from "qrcode-terminal";
import { config } from "./config.js";
import { getState, setPaused, setMode, allow, disallow, block, unblock } from "./state.js";
import { resolveSender, senderIn, normalizeNumber } from "./sender.js";
import { HistoryIndex } from "./retrieval.js";
import { decideReply } from "./brain.js";
import { describeAI } from "./ai.js";
import { findBrowser } from "./browser.js";
import { messageText, setMediaErrorHandler } from "./media.js";
import { canTranscribe } from "./transcribe.js";
import { getMemory, updateMemory, forgetMemory, listMemories, addNote, notesText } from "./memory.js";
import { listStickers, addSticker, removeSticker, stickerData } from "./stickers.js";
import { syncHistory } from "./sync.js";

const { Client, LocalAuth, MessageMedia } = pkg;

const history = HistoryIndex.load();
const myName = config.myName || (fs.existsSync(config.historyFile) ? JSON.parse(fs.readFileSync(config.historyFile, "utf8")).me : "") || "me";
console.log(
  `Loaded ${history.pairs.length} past reply examples (${history.syncedCount || 0} read from your chats, ${history.liveCount || 0} learned live). Replying as "${myName}" using ${describeAI()}.`
);
console.log(
  `Voice notes: ${canTranscribe() ? "on (" + config.transcribe.provider + ")" : "off (set TRANSCRIBE_API_KEY)"} · Photos/stickers: ${config.seeImages ? "on" : "off"} · ` +
    `Saved stickers: ${listStickers().length} · Learning: ${config.learnLive ? "on" : "off"} · Notes: ${config.memoryEnabled ? "on" : "off"}`
);

const browserPath = findBrowser();
if (browserPath) console.log(`Browser: ${browserPath}`);

const client = new Client({
  authStrategy: new LocalAuth({ dataPath: config.sessionDir }),
  puppeteer: {
    headless: true,
    ...(browserPath ? { executablePath: browserPath } : {}),
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  },
  ...(config.pairPhone ? { pairWithPhoneNumber: { phoneNumber: config.pairPhone, showNotification: true } } : {}),
});

let myId = "";
const myIds = new Set();         // your own chat IDs (phone and private ID), for "Message yourself"
const recentSkips = [];          // last few skipped messages and why, shown by /status
const pending = new Map();       // chatId -> debounce timer
const takeoverUntil = new Map(); // chatId -> timestamp: you replied yourself, bot stays out
const sentLog = new Map();       // chatId -> [timestamps] for rate limiting
const botSent = new Set();       // "chatId|text" of messages the bot is sending right now
const learnTimers = new Map();   // chatId -> timer: learn from what you typed once you're done
const memoryTimers = new Map();  // chatId -> timer: update notes once the chat goes quiet
const phoneOf = new Map();       // chatId -> their phone number (for /notes 07...)
const activeChats = new Set();   // chats the bot is allowed to reply in (notes are kept only for these)

// IDs of every message the bot sent, saved so it never "learns" from its own replies
let botSentIds = new Set();
try {
  if (fs.existsSync(config.botSentFile)) botSentIds = new Set(JSON.parse(fs.readFileSync(config.botSentFile, "utf8")));
} catch {}
let botSentSaveTimer = null;
function rememberSent(sent) {
  const id = sent?.id?._serialized;
  if (!id) return;
  botSentIds.add(id);
  clearTimeout(botSentSaveTimer);
  botSentSaveTimer = setTimeout(() => {
    const ids = [...botSentIds].slice(-3000);
    botSentIds = new Set(ids);
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(config.botSentFile, JSON.stringify(ids));
  }, 1000);
}
// Replies already learned (so a restart doesn't learn them twice)
const learnedIds = new Set(history.pairs.filter((p) => p.id).map((p) => p.id));

const log = (...a) => console.log(new Date().toLocaleTimeString("en-KE", { timeZone: config.timezone }), ...a);
const toSelf = (text) => myId && client.sendMessage(myId, text).catch((e) => log("Couldn't message you:", e.message));

// Tell you (at most once an hour per kind) when voice notes or photos can't be processed
const mediaErrorAt = {};
setMediaErrorHandler((kind, error) => {
  const key = kind === "voice note" || kind === "audio" ? "audio" : "image";
  if (Date.now() - (mediaErrorAt[key] || 0) < 3600_000) return;
  mediaErrorAt[key] = Date.now();
  const hint = key === "audio"
    ? (/40[13]/.test(error) ? "\nYour TRANSCRIBE_API_KEY looks wrong - check it in .env (free key: console.groq.com/keys)." : "")
    : "\nIf your AI model can't see images, set SEE_IMAGES=false in .env.";
  toSelf(`⚠️ Couldn't process a ${kind}: ${error.slice(0, 200)}${hint}`);
});

// Questions the bot asked you about someone ("who is Kevo?"), keyed by the id of the question message.
// You answer by swipe-replying to the question in Message yourself (or with /answer ...).
const questionsFile = config.dataDir + "/owner-questions.json";
let ownerQuestions = {};
try {
  if (fs.existsSync(questionsFile)) ownerQuestions = JSON.parse(fs.readFileSync(questionsFile, "utf8"));
} catch {}
const saveQuestions = () => {
  // keep the last 3 days
  for (const [k, q] of Object.entries(ownerQuestions)) if (Date.now() - q.at > 3 * 86400_000) delete ownerQuestions[k];
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(questionsFile, JSON.stringify(ownerQuestions, null, 1));
};

async function askOwner(chatId, name, question) {
  const recent = Object.values(ownerQuestions).filter((q) => q.chatId === chatId && Date.now() - q.at < 30 * 60_000);
  if (recent.some((q) => q.question === question) || recent.length >= 2) return; // don't nag
  const sent = await toSelf(`❓ *${name}* - ${question}

_Swipe-reply to this message with the answer and I'll remember it for chats with ${name}._`);
  const id = sent?.id?._serialized;
  if (!id) return;
  ownerQuestions[id] = { chatId, name, question, at: Date.now() };
  saveQuestions();
  log(`❓ Asked you about ${name}: ${question}`);
}

async function answerQuestion(qid, answer) {
  const q = ownerQuestions[qid];
  if (!q || !answer.trim()) return false;
  delete ownerQuestions[qid];
  saveQuestions();
  addNote(q.chatId, q.name, `${q.question} → ${answer.trim()}`, phoneOf.get(q.chatId) || "");
  toSelf(`📝 Got it, noted for chats with *${q.name}*.`);
  log(`📝 You answered about ${q.name}: ${answer.trim().slice(0, 80)}`);
  // If they're still waiting on a reply, answer them now with the new info
  try {
    const chat = await client.getChatById(q.chatId);
    const last = (await chat.fetchMessages({ limit: 5 })).filter((m) => CONVO_TYPES.has(m.type)).pop();
    if (last && !last.fromMe && !pending.has(q.chatId) && (takeoverUntil.get(q.chatId) || 0) <= Date.now()) {
      await respond(q.chatId, q.name);
    }
  } catch (e) {
    log("Couldn't follow up after your answer:", e.message);
  }
  return true;
}
const skip = (who, why) => {
  log(`   skipped ${who}: ${why}`);
  recentSkips.unshift(`${new Date().toLocaleTimeString("en-KE", { timeZone: config.timezone, hour: "2-digit", minute: "2-digit" })} ${who}: ${why}`);
  recentSkips.length = Math.min(recentSkips.length, 5);
};
const chatIdOf = async (msg, fallback) => {
  try {
    return (await msg.getChat()).id._serialized;
  } catch {
    return fallback;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtTime = (ts) => new Date(ts * 1000).toLocaleTimeString("en-KE", { timeZone: config.timezone, hour: "2-digit", minute: "2-digit" });
const isOtherChat = (id) => id.endsWith("@g.us") || id.endsWith("@broadcast") || id.endsWith("@newsletter");
// What the bot remembers about a message it is sending, to recognise it in message_create
const sentKey = (chatId, msg) => `${chatId}|${msg.type === "chat" ? msg.body : "[" + msg.type + "]"}`;

// Message types that are part of a conversation (others are calls, system notices, deleted messages...)
const CONVO_TYPES = new Set(["chat", "ptt", "audio", "image", "sticker", "video", "document", "location", "vcard"]);
// Incoming types the bot can understand and reply to
const UNDERSTOOD = new Set(["chat", "ptt", "audio", "image", "sticker"]);

/**
 * Loads a chat as text, oldest first. Media in the last `processLast` messages is
 * transcribed/described; older media shows as a placeholder (or the cached text).
 */
async function loadChat(chat, limit = 30, processLast = 6) {
  const raw = (await chat.fetchMessages({ limit })).filter((m) => CONVO_TYPES.has(m.type));
  const out = [];
  for (const [i, m] of raw.entries()) {
    const text = (await messageText(m, { process: i >= raw.length - processLast })).trim();
    if (!text) continue;
    let replyTo = null;
    if (m.hasQuotedMsg && i >= raw.length - 12) {
      try {
        const q = await m.getQuotedMessage();
        if (q) replyTo = { who: q.fromMe ? "me" : "them", text: (await messageText(q)).trim() };
      } catch {}
    }
    out.push({ who: m.fromMe ? "me" : "them", text, ts: m.timestamp, id: m.id._serialized, type: m.type, replyTo });
  }
  return out;
}

client.on("qr", (qr) => {
  console.log("\nScan this with WhatsApp on your phone: Settings → Linked devices → Link a device\n");
  qrcode.generate(qr, { small: true });
});
client.on("code", (code) => {
  console.log(`\nPairing code: ${code}\nOn your phone: WhatsApp → Settings → Linked devices → Link a device → "Link with phone number instead", then type the code.\n`);
});
client.on("authenticated", () => log("Logged in."));
client.on("auth_failure", (m) => { console.error("Login failed:", m); process.exit(1); });
client.on("disconnected", (reason) => { console.error("Disconnected:", reason); process.exit(1); }); // let pm2 restart us

client.on("ready", async () => {
  myId = client.info.wid._serialized;
  myIds.add(myId);
  try {
    const [me] = await client.getContactLidAndPhone([myId]);
    if (me?.lid) myIds.add(me.lid);
  } catch {}
  const s = getState();
  log(`Bot is live. Mode: ${s.mode}${s.paused ? " (PAUSED)" : ""}. Allowlist: ${s.allowlist.join(", ") || "(empty)"}`);
  toSelf(`🤖 Auto-reply is ON (${s.mode} mode${s.paused ? ", paused" : ""}). Send /help here for commands.`);
  // Give WhatsApp a moment to finish syncing (and to re-deliver your own recent replies), then catch up
  setTimeout(async () => {
    await catchUp().catch((e) => log("Catch-up failed:", e.message));
    // then learn from your chats in the background, and again every SYNC_EVERY_HOURS
    if (config.syncHistory) {
      runSync(false);
      if (config.syncEveryMs > 0) setInterval(() => runSync(false), config.syncEveryMs);
    }
  }, 20_000);
});

let syncing = false;
async function runSync(tellMe) {
  if (syncing) return tellMe && toSelf("📚 Already reading your chats, hang on...");
  syncing = true;
  const started = Date.now();
  log("📚 Reading your chats to learn how you reply...");
  try {
    const { chats, added } = await syncHistory({ client, history, skipIds: botSentIds, learnedIds, myIds, log });
    const secs = Math.round((Date.now() - started) / 1000);
    log(`📚 Read ${chats} chat(s) in ${secs}s: learned ${added} new example(s). Total examples: ${history.pairs.length}.`);
    if (tellMe || added >= 20) toSelf(`📚 Read ${chats} chat(s) and learned ${added} new reply example(s) from them. Total examples: ${history.pairs.length}.`);
  } catch (e) {
    log("Couldn't read your chats:", e.message);
    if (tellMe) toSelf(`❌ Couldn't read your chats: ${e.message}`);
  } finally {
    syncing = false;
  }
}

// Fires for every message, including ones YOU send from your phone.
client.on("message_create", async (msg) => {
  if (!msg.fromMe) return;
  try {
    // "Message yourself": commands, and stickers to save
    // After a restart WhatsApp re-delivers recent messages; work out how old this one really is
    const ageMs = Date.now() - msg.timestamp * 1000;
    if (myIds.has(msg.to) || msg.to === msg.from) {
      // don't re-run old commands (e.g. a /pause from yesterday) after a restart
      if (msg.type === "chat" && msg.body.startsWith("/")) { if (ageMs < 120_000) await handleCommand(msg.body.trim()); }
      else if (msg.type === "chat" && msg.hasQuotedMsg && ageMs < 120_000) {
        // your answer to one of the bot's ❓ questions
        const q = await msg.getQuotedMessage().catch(() => null);
        if (q && ownerQuestions[q.id._serialized]) await answerQuestion(q.id._serialized, msg.body);
      }
      else if (msg.type === "sticker") await saveSticker(msg, "saved", true);
      return;
    }
    if (isOtherChat(msg.to)) return;
    const chatId = await chatIdOf(msg, msg.to);

    // Was this sent by the bot?
    const key = sentKey(chatId, msg);
    if (botSent.has(key)) { botSent.delete(key); return; }

    // You replied yourself → bot backs off this chat for a while, counted from when you actually sent it
    const until = msg.timestamp * 1000 + config.takeoverMs;
    if (until > Date.now() && until > (takeoverUntil.get(chatId) || 0)) {
      takeoverUntil.set(chatId, until);
      if (pending.has(chatId)) { clearTimeout(pending.get(chatId)); pending.delete(chatId); }
      const name = (await msg.getChat().catch(() => null))?.name || chatId;
      log(`You replied to ${name} yourself - bot quiet there until ${new Date(until).toLocaleTimeString("en-KE", { timeZone: config.timezone })}.`);
    }

    // A sticker you chose to send is one you like
    if (msg.type === "sticker") saveSticker(msg, "you", false).catch(() => {});

    // Learn from what you typed, once you've finished (you may send a few messages)
    if (config.learnLive) {
      clearTimeout(learnTimers.get(chatId));
      learnTimers.set(chatId, setTimeout(() => {
        learnTimers.delete(chatId);
        learnFromChat(chatId).catch((e) => log("Couldn't learn from your reply:", e.message));
      }, config.learnAfterMs));
    }
    if (activeChats.has(chatId) || getMemory(chatId)) scheduleMemory(chatId);
  } catch (e) {
    log("Error handling your message:", e.message);
  }
});

async function saveSticker(msg, source, confirm) {
  if (!msg.hasMedia) return;
  const media = await msg.downloadMedia();
  if (!media?.data) return;
  const { sticker, isNew } = await addSticker(media.data, media.mimetype, source);
  if (isNew) log(`Saved sticker ${sticker.id}: ${sticker.description}`);
  if (confirm) {
    toSelf(isNew
      ? `🏷️ Saved sticker *${sticker.id}*: ${sticker.description}\n(/unsticker ${sticker.id} to remove)`
      : `🏷️ Already saved as *${sticker.id}*`);
  }
}

/**
 * Turns your latest manual reply in a chat into a new example: what they said → what you said.
 */
async function learnFromChat(chatId) {
  const chat = await client.getChatById(chatId);
  if (chat.isGroup) return;
  const msgs = await loadChat(chat, 40, 8);
  // your latest block of messages
  let end = msgs.length - 1;
  while (end >= 0 && msgs[end].who !== "me") end--;
  if (end < 0) return;
  let start = end;
  while (start > 0 && msgs[start - 1].who === "me") start--;
  const mine = msgs.slice(start, end + 1);
  // only messages you typed (not the bot), with real words in them
  if (mine.some((m) => botSentIds.has(m.id))) return;
  const reply = mine.filter((m) => m.type === "chat").map((m) => m.text).join("\n");
  if (!reply.trim()) return;
  const lastId = mine[mine.length - 1].id;
  if (learnedIds.has(lastId)) return;

  // what came before, grouped into turns (stop at a gap of 6 hours)
  const turns = [];
  for (let i = start - 1; i >= 0 && turns.length < 4; i--) {
    if (msgs[i + 1].ts - msgs[i].ts > 6 * 3600) break;
    const last = turns[0];
    if (last && last.who === msgs[i].who) last.text = msgs[i].text + "\n" + last.text;
    else turns.unshift({ who: msgs[i].who, text: msgs[i].text });
  }
  if (!turns.length || turns[turns.length - 1].who !== "them") return; // only real replies

  learnedIds.add(lastId);
  history.learn({
    chat: chat.name || "",
    source: "whatsapp",
    group: false,
    live: true,
    context: turns,
    prompt: turns.filter((t) => t.who === "them").slice(-2).map((t) => t.text).join("\n"),
    reply,
    ts: mine[0].ts * 1000,
    id: lastId,
  });
  log(`📚 Learned from your reply to ${chat.name}: ${JSON.stringify(reply.slice(0, 60))}`);
}

/** Update the notes about this person once the chat has been quiet for a while. */
function scheduleMemory(chatId, name) {
  if (!config.memoryEnabled) return;
  clearTimeout(memoryTimers.get(chatId));
  memoryTimers.set(chatId, setTimeout(async () => {
    memoryTimers.delete(chatId);
    try {
      const chat = await client.getChatById(chatId);
      const msgs = await loadChat(chat, 60, 0);
      const who = name || chat.name || "them";
      const updated = await updateMemory(chatId, who, myName, msgs.map((m) => ({ who: m.who, text: m.text, ts: m.ts * 1000 })), phoneOf.get(chatId) || "");
      if (updated) log(`📝 Updated notes about ${who}`);
    } catch (e) {
      log("Couldn't update notes:", e.message);
    }
  }, config.memoryAfterMs));
}

/** Why the bot may not reply to this person, or "" if it may. */
function whyNotAllowed(sender) {
  const s = getState();
  if (s.paused) return "bot is paused (/resume to turn on)";
  if (senderIn(s.blocklist, sender)) return "on your blocklist";
  if (s.mode === "allowlist" && !senderIn(s.allowlist, sender)) {
    return sender.phone
      ? `${sender.phone} isn't in your allowlist (${s.allowlist.join(", ") || "empty"})`
      : `WhatsApp is hiding their number. To allow them, send "/allow ${sender.lid}" in Message yourself`;
  }
  if (s.mode === "contacts" && !sender.isMyContact) return "not saved in your contacts";
  return "";
}

/**
 * On start-up: find allowed one-on-one chats where they messaged last (within CATCHUP_HOURS)
 * and you never answered, and reply to them one by one.
 */
async function catchUp() {
  if (!config.catchupMs || getState().paused) return;
  const since = Date.now() - config.catchupMs;
  let chats = [];
  try {
    chats = await client.getChats();
  } catch (e) {
    return log("Couldn't check for unanswered chats:", e.message);
  }
  const waiting = [];
  for (const chat of chats) {
    const chatId = chat.id._serialized;
    if (chat.isGroup || isOtherChat(chatId) || myIds.has(chatId)) continue;
    if (!chat.timestamp || chat.timestamp * 1000 < since) continue;
    try {
      const last = (await chat.fetchMessages({ limit: 10 })).filter((m) => CONVO_TYPES.has(m.type)).pop();
      if (!last || last.fromMe || last.timestamp * 1000 < since) continue;
      const sender = await resolveSender(client, last);
      if (whyNotAllowed(sender)) continue;
      if ((takeoverUntil.get(chatId) || 0) > Date.now() || pending.has(chatId)) continue;
      if (!UNDERSTOOD.has(last.type)) continue;
      if (sender.phone) phoneOf.set(chatId, sender.phone);
      waiting.push({ chatId, name: sender.name, ts: last.timestamp });
    } catch (e) {
      log(`Couldn't check ${chat.name}:`, e.message);
    }
  }
  if (!waiting.length) return log("No unanswered chats from your allowlist.");
  waiting.sort((a, b) => a.ts - b.ts); // whoever has waited longest goes first
  log(`📬 ${waiting.length} unanswered chat(s): ${waiting.map((w) => w.name).join(", ")}. Replying now...`);
  for (const [i, w] of waiting.entries()) {
    if (getState().paused) break;
    if (pending.has(w.chatId)) continue; // they wrote again meanwhile; the normal flow handles it
    activeChats.add(w.chatId);
    scheduleMemory(w.chatId, w.name);
    await respond(w.chatId, w.name).catch((e) => {
      log(`Error replying to ${w.name}:`, e.message);
      toSelf(`❌ Couldn't reply to *${w.name}*: ${e.message}`);
    });
    if (i < waiting.length - 1) await sleep(5000 + Math.random() * 10000);
  }
}

// Incoming messages from other people
client.on("message", async (msg) => {
  try {
    if (msg.fromMe || msg.isStatus || msg.from === "status@broadcast" || isOtherChat(msg.from)) return;

    const sender = await resolveSender(client, msg);
    const name = sender.name;
    const who = `${name} (${sender.phone || (sender.lid ? "private ID " + sender.lid : "unknown number")})`;
    log(`← ${who}: ${msg.type === "chat" ? JSON.stringify(msg.body.slice(0, 80)) : "[" + msg.type + "]"}`);

    if (Date.now() / 1000 - msg.timestamp > 300) return skip(who, "old message (sent more than 5 min ago)");
    const notAllowed = whyNotAllowed(sender);
    if (notAllowed) return skip(who, notAllowed);

    const chatId = await chatIdOf(msg, msg.from);
    if (sender.phone) phoneOf.set(chatId, sender.phone);
    activeChats.add(chatId);
    scheduleMemory(chatId, name);
    if ((takeoverUntil.get(chatId) || 0) > Date.now()) {
      const left = Math.ceil(((takeoverUntil.get(chatId) || 0) - Date.now()) / 60000);
      return skip(who, `you're chatting with them yourself (bot steps back in ${left} min after your last message, TAKEOVER_MINUTES)`);
    }

    if (!UNDERSTOOD.has(msg.type)) {
      if (["video", "document"].includes(msg.type)) toSelf(`📎 ${name} sent a ${msg.type} - not auto-replied.`);
      return skip(who, `${msg.type} messages aren't auto-replied`);
    }

    // Start transcribing/describing media straight away, while we wait for them to finish typing
    if (msg.type !== "chat") messageText(msg, { process: true }).then((t) => log(`   ${name}: ${t.slice(0, 120)}`)).catch(() => {});

    // Debounce: people often send several messages in a row. Wait for them to finish.
    if (busy.has(chatId)) {
      lookAgain.set(chatId, name);
      return log(`   bot is mid-reply to ${name}; will look at this right after`);
    }
    log(`   will reply to ${name} in ${config.debounceMs / 1000}s unless they keep typing...`);
    if (pending.has(chatId)) clearTimeout(pending.get(chatId));
    pending.set(chatId, setTimeout(() => {
      pending.delete(chatId);
      respond(chatId, name).catch((e) => {
        log(`Error replying to ${name}:`, e.message);
        toSelf(`❌ Couldn't reply to *${name}*: ${e.message}`);
      });
    }, config.debounceMs));
  } catch (e) {
    log("Error handling message:", e.message);
  }
});

// A chat the bot is replying in right now. Messages that arrive meanwhile get a follow-up look afterwards,
// because the bot's reply lands after them and would otherwise make them look answered.
const busy = new Set();
const lookAgain = new Map(); // chatId -> name

async function respond(chatId, name, followUp = false) {
  if (busy.has(chatId)) { lookAgain.set(chatId, name); return; }
  busy.add(chatId);
  try {
    await respondOnce(chatId, name, followUp);
  } finally {
    busy.delete(chatId);
    if (lookAgain.has(chatId)) {
      const n = lookAgain.get(chatId);
      lookAgain.delete(chatId);
      setTimeout(() => respond(chatId, n, true).catch((e) => log(`Error replying to ${n}:`, e.message)), config.debounceMs);
    }
  }
}

async function respondOnce(chatId, name, followUp) {
  if (getState().paused || (takeoverUntil.get(chatId) || 0) > Date.now()) return;

  // rate limit
  const hourAgo = Date.now() - 3600_000;
  const recent = (sentLog.get(chatId) || []).filter((t) => t > hourAgo);
  if (recent.length >= config.maxRepliesPerHour) return skip(name, `already replied ${recent.length} times this hour (MAX_REPLIES_PER_HOUR)`);

  const chat = await client.getChatById(chatId);
  const transcript = (await loadChat(chat, 30, 6)).map((m) => ({ ...m, time: fmtTime(m.ts) }));
  if (!transcript.length) return skip(name, "couldn't load the chat");
  // On a follow-up the bot's own reply may come after their new message(s); look past it
  let lastIdx = transcript.length - 1;
  if (followUp) while (lastIdx >= 0 && transcript[lastIdx].who === "me" && botSentIds.has(transcript[lastIdx].id)) lastIdx--;
  if (lastIdx < 0 || transcript[lastIdx].who === "me") return skip(name, "you already answered");

  // What did they just say? (their last turn)
  const lastTheirs = [];
  for (let i = lastIdx; i >= 0 && transcript[i].who === "them"; i--) lastTheirs.unshift(transcript[i].text);
  const query = lastTheirs.join("\n");
  // how long they've been waiting since their first unanswered message
  let firstTheirs = lastIdx;
  while (firstTheirs > 0 && transcript[firstTheirs - 1].who === "them") firstTheirs--;
  const waitedMin = Math.round((Date.now() / 1000 - transcript[firstTheirs].ts) / 60);

  await chat.sendSeen().catch(() => {});
  log(`   asking ${describeAI()}...`);
  const decision = await decideReply({
    myName,
    contactName: name,
    transcript: transcript.slice(-20),
    similar: history.search(query, 8, chat.name || name),
    withPerson: history.fromChat(chat.name || name, 6),
    notes: config.memoryEnabled ? notesText(getMemory(chatId)) : "",
    waitedMin,
  });

  // You may have jumped in while the AI was thinking
  if (getState().paused || (takeoverUntil.get(chatId) || 0) > Date.now()) return;

  fs.appendFileSync(config.logFile, JSON.stringify({ at: new Date().toISOString(), chat: name, theySaid: query, ...decision }) + "\n");

  if (decision.askOwner) askOwner(chatId, name, decision.askOwner).catch((e) => log("Couldn't ask you:", e.message));

  if (decision.action === "handoff") {
    log(`HANDOFF ${name}: ${decision.reason}`);
    toSelf(`⚠️ Didn't auto-reply to *${name}*\nThey said: "${query.slice(0, 300)}"\nWhy: ${decision.reason}`);
    return;
  }
  if (decision.action === "ignore") {
    log(`No reply needed for ${name}: ${decision.reason}`);
    return;
  }

  for (const [i, { text, quoteId }] of decision.messages.entries()) {
    await chat.sendStateTyping();
    // Type at a human pace: ~5 chars/sec, between 2 and 12 seconds
    await sleep(Math.min(12000, Math.max(2000, text.length * 200)) + Math.random() * 1500);
    if ((takeoverUntil.get(chatId) || 0) > Date.now()) break;
    botSent.add(`${chatId}|${text}`);
    let sent;
    try {
      sent = await client.sendMessage(chatId, text, quoteId ? { quotedMessageId: quoteId } : {});
    } catch (e) {
      if (!quoteId) throw e;
      log(`   couldn't quote that message (${e.message}), sending normally`);
      sent = await client.sendMessage(chatId, text);
    }
    rememberSent(sent);
    if (i < decision.messages.length - 1) await sleep(800 + Math.random() * 1500);
  }
  await chat.clearState().catch(() => {});

  let stickerNote = "";
  if (decision.sticker && (takeoverUntil.get(chatId) || 0) <= Date.now()) {
    const st = stickerData(decision.sticker);
    if (st) {
      await sleep(1000 + Math.random() * 2000);
      botSent.add(`${chatId}|[sticker]`);
      try {
        rememberSent(await client.sendMessage(chatId, new MessageMedia(st.mimetype || "image/webp", st.data), { sendMediaAsSticker: true }));
        stickerNote = ` + sticker ${st.id} (${st.description})`;
      } catch (e) {
        botSent.delete(`${chatId}|[sticker]`);
        log(`Couldn't send sticker ${st.id}:`, e.message);
      }
    }
  }

  sentLog.set(chatId, [...recent, Date.now()]);
  scheduleMemory(chatId, name);
  const shown = decision.messages.map((m) => (m.quoteId ? `↩️ "${m.quoted.slice(0, 40)}" → ${m.text}` : m.text));
  log(`→ ${name}: ${shown.join(" | ")}${stickerNote}`);
  if (config.notifySelfOnReply) {
    toSelf(`🤖 Replied to *${name}*\nThey: "${query.slice(0, 200)}"\nBot: ${shown.map((t) => `"${t}"`).join("\n")}${stickerNote}\nVibe: ${decision.reason}`);
  }
}

/** Finds saved notes by number or name */
function findMemory(q) {
  const digits = normalizeNumber(q);
  const lower = q.toLowerCase();
  return listMemories().find(
    (m) => (digits && (m.phone === digits || m.chatId.startsWith(digits + "@"))) || (!digits && m.name?.toLowerCase().includes(lower))
  );
}

async function handleCommand(text) {
  const [cmd, ...args] = text.split(/\s+/);
  const arg = normalizeNumber(args[0]);
  const rest = args.join(" ").trim();
  switch (cmd.toLowerCase()) {
    case "/pause": setPaused(true); return toSelf("⏸️ Auto-reply paused. /resume to turn back on.");
    case "/resume": setPaused(false); return toSelf("▶️ Auto-reply resumed.");
    case "/allow":
      if (!arg) return toSelf("Usage: /allow 0712345678");
      allow(arg);
      return toSelf(`✅ Will reply to ${arg}`);
    case "/remove":
      if (!arg) return toSelf("Usage: /remove 0712345678");
      disallow(arg);
      return toSelf(`🗑️ Won't reply to ${arg} any more`);
    case "/block":
      if (!arg) return toSelf("Usage: /block 0712345678");
      block(arg);
      return toSelf(`🚫 Will never reply to ${arg}`);
    case "/unblock":
      if (!arg) return toSelf("Usage: /unblock 0712345678");
      unblock(arg);
      return toSelf(`Unblocked ${arg}`);
    case "/mode":
      if (!["allowlist", "contacts"].includes(args[0])) return toSelf("Usage: /mode allowlist   or   /mode contacts");
      setMode(args[0]);
      return toSelf(`Mode set to ${args[0]}`);
    case "/notes": {
      if (!rest) {
        const all = listMemories();
        return toSelf(all.length
          ? `📝 Notes on ${all.length} people:\n${all.map((m) => `• ${m.name}${m.phone ? " (" + m.phone + ")" : ""}`).join("\n")}\n\nSend /notes <number or name> to read one.`
          : "📝 No notes yet. They're written after a chat with someone goes quiet.");
      }
      const m = findMemory(rest);
      if (!m) return toSelf(`No notes about "${rest}" yet.`);
      return toSelf(`📝 *${m.name}* (updated ${new Date(m.updated).toLocaleString("en-KE", { timeZone: config.timezone })})\n\n${notesText(m)}`);
    }
    case "/forget": {
      if (!rest) return toSelf("Usage: /forget 0712345678   (or their name)");
      const m = findMemory(rest);
      if (!m || !forgetMemory(m.chatId)) return toSelf(`No notes about "${rest}".`);
      return toSelf(`🧹 Forgot everything noted about ${m.name}.`);
    }
    case "/stickers": {
      const all = listStickers();
      if (!all.length) return toSelf("🏷️ No saved stickers yet. Forward stickers you like to this chat to save them.");
      return toSelf(`🏷️ ${all.length} saved stickers:\n${all.map((s) => `${s.id}: ${s.description}`).join("\n")}`.slice(0, 4000));
    }
    case "/unsticker": {
      const id = (args[0] || "").toLowerCase();
      if (!id) return toSelf("Usage: /unsticker s3");
      return toSelf(removeSticker(id) ? `🗑️ Removed sticker ${id}` : `No sticker called ${id}. Send /stickers to see them.`);
    }
    case "/answer": {
      // answers the most recent open question
      const latest = Object.entries(ownerQuestions).sort((a, b) => b[1].at - a[1].at)[0];
      if (!latest) return toSelf("No open questions right now.");
      if (!rest) return toSelf(`Latest question (about ${latest[1].name}): ${latest[1].question}\nAnswer with /answer <your answer>, or swipe-reply to the question.`);
      return answerQuestion(latest[0], rest);
    }
    case "/sync":
      toSelf("📚 Reading your chats now. I'll tell you when I'm done.");
      return runSync(true);
    case "/status": {
      const s = getState();
      return toSelf(
        `🤖 ${s.paused ? "PAUSED" : "ON"} · mode: ${s.mode} · AI: ${describeAI()}\n` +
          `Allowlist: ${s.allowlist.join(", ") || "(empty)"}\nBlocklist: ${s.blocklist.join(", ") || "(empty)"}\n` +
          `Past examples: ${history.pairs.length} (${history.syncedCount || 0} read from your chats, ${history.liveCount || 0} learned from you live)\n` +
          `Voice notes: ${canTranscribe() ? "on" : "off"} · Photos: ${config.seeImages ? "on" : "off"} · Stickers saved: ${listStickers().length} · People with notes: ${listMemories().length}` +
          (recentSkips.length ? `\n\nRecently skipped:\n${recentSkips.join("\n")}` : "")
      );
    }
    default:
      return toSelf(
        "Commands:\n/pause · /resume · /status\n/allow 07… · /remove 07…\n/block 07… · /unblock 07…\n/mode allowlist | contacts\n" +
          "/notes · /notes 07… · /forget 07…\n/stickers · /unsticker s3\n/answer … (answers the bot's latest ❓ question)\n/sync (learn from your chats now)\n\nForward a sticker here to save it for the bot. Swipe-reply to a ❓ question to answer it."
      );
  }
}

log("Starting WhatsApp...");
client.initialize();
