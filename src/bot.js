// The WhatsApp side: logs in as a linked device on your number, watches incoming
// messages, and replies in your voice.
//
// Control it from your phone by sending commands to yourself ("Message yourself" chat):
//   /pause  /resume  /status  /allow 2547...  /remove 2547...  /block 2547...  /mode allowlist|contacts  /help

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

const { Client, LocalAuth } = pkg;

const history = HistoryIndex.load();
const myName = config.myName || (fs.existsSync(config.historyFile) ? JSON.parse(fs.readFileSync(config.historyFile, "utf8")).me : "") || "me";
console.log(`Loaded ${history.pairs.length} past reply examples. Replying as "${myName}" using ${describeAI()}.`);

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
const pending = new Map();      // chatId -> debounce timer
const takeoverUntil = new Map(); // chatId -> timestamp: you replied yourself, bot stays out
const sentLog = new Map();       // chatId -> [timestamps] for rate limiting
const botSent = new Set();       // "chatId|text" of messages the bot itself sent

const log = (...a) => console.log(new Date().toLocaleTimeString("en-KE", { timeZone: config.timezone }), ...a);
const toSelf = (text) => myId && client.sendMessage(myId, text).catch((e) => log("Couldn't message you:", e.message));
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
});

// Fires for every message, including ones YOU send from your phone.
client.on("message_create", async (msg) => {
  if (!msg.fromMe) return;

  // Commands to yourself
  if (myIds.has(msg.to) || msg.to === msg.from) {
    if (msg.body.startsWith("/")) await handleCommand(msg.body.trim());
    return;
  }
  if (msg.to.endsWith("@g.us") || msg.to.endsWith("@broadcast") || msg.to.endsWith("@newsletter")) return;
  const chatId = await chatIdOf(msg, msg.to);
  // Was this sent by the bot?
  const key = `${chatId}|${msg.body}`;
  if (botSent.has(key)) { botSent.delete(key); return; }

  // You replied yourself → bot backs off this chat for a while
  takeoverUntil.set(chatId, Date.now() + config.takeoverMs);
  if (pending.has(chatId)) { clearTimeout(pending.get(chatId)); pending.delete(chatId); }
  log(`You replied in ${chatId} yourself - bot quiet there for ${config.takeoverMs / 60000} min.`);
});

// Incoming messages from other people
client.on("message", async (msg) => {
  try {
    if (msg.fromMe || msg.isStatus || msg.from === "status@broadcast" || msg.from.endsWith("@g.us") || msg.from.endsWith("@newsletter") || msg.from.endsWith("@broadcast")) return;

    const sender = await resolveSender(client, msg);
    const name = sender.name;
    const who = `${name} (${sender.phone || (sender.lid ? "private ID " + sender.lid : "unknown number")})`;
    log(`← ${who}: ${msg.type === "chat" ? JSON.stringify(msg.body.slice(0, 80)) : "[" + msg.type + "]"}`);

    if (Date.now() / 1000 - msg.timestamp > 300) return skip(who, "old message (sent more than 5 min ago)");
    const s = getState();
    if (s.paused) return skip(who, "bot is paused (/resume to turn on)");
    if (senderIn(s.blocklist, sender)) return skip(who, "on your blocklist");
    if (s.mode === "allowlist" && !senderIn(s.allowlist, sender)) {
      const hint = sender.phone
        ? `${sender.phone} isn't in your allowlist (${s.allowlist.join(", ") || "empty"})`
        : `WhatsApp is hiding their number. To allow them, send "/allow ${sender.lid}" in Message yourself`;
      return skip(who, hint);
    }
    if (s.mode === "contacts" && !sender.isMyContact) return skip(who, "not saved in your contacts");

    const chatId = await chatIdOf(msg, msg.from);
    if ((takeoverUntil.get(chatId) || 0) > Date.now()) return skip(who, "you replied there yourself recently");

    if (msg.type !== "chat") {
      // Voice notes, photos, stickers... the bot can't see these
      if (["ptt", "audio", "image", "video", "document"].includes(msg.type)) {
        toSelf(`📎 ${name} sent a ${msg.type === "ptt" ? "voice note" : msg.type} - not auto-replied.`);
      }
      return skip(who, `${msg.type} messages aren't auto-replied`);
    }

    // Debounce: people often send several messages in a row. Wait for them to finish.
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

async function respond(chatId, name) {
  if (getState().paused || (takeoverUntil.get(chatId) || 0) > Date.now()) return;

  // rate limit
  const hourAgo = Date.now() - 3600_000;
  const recent = (sentLog.get(chatId) || []).filter((t) => t > hourAgo);
  if (recent.length >= config.maxRepliesPerHour) return skip(name, `already replied ${recent.length} times this hour (MAX_REPLIES_PER_HOUR)`);

  const chat = await client.getChatById(chatId);
  const raw = await chat.fetchMessages({ limit: 30 });
  const transcript = raw
    .filter((m) => m.type === "chat" && m.body)
    .map((m) => ({ who: m.fromMe ? "me" : "them", text: m.body, time: fmtTime(m.timestamp) }));
  if (!transcript.length) return skip(name, "couldn't load the chat");
  if (transcript[transcript.length - 1].who === "me") return skip(name, "you already answered");

  // What did they just say? (their last turn)
  const lastTheirs = [];
  for (let i = transcript.length - 1; i >= 0 && transcript[i].who === "them"; i--) lastTheirs.unshift(transcript[i].text);
  const query = lastTheirs.join("\n");

  await chat.sendSeen().catch(() => {});
  log(`   asking ${describeAI()}...`);
  const decision = await decideReply({
    myName,
    contactName: name,
    transcript: transcript.slice(-20),
    similar: history.search(query, 8, name),
    withPerson: history.fromChat(name, 6),
  });

  // You may have jumped in while the AI was thinking
  if (getState().paused || (takeoverUntil.get(chatId) || 0) > Date.now()) return;

  fs.appendFileSync(config.logFile, JSON.stringify({ at: new Date().toISOString(), chat: name, theySaid: query, ...decision }) + "\n");

  if (decision.action === "handoff") {
    log(`HANDOFF ${name}: ${decision.reason}`);
    toSelf(`⚠️ Didn't auto-reply to *${name}*\nThey said: "${query.slice(0, 300)}"\nWhy: ${decision.reason}`);
    return;
  }
  if (decision.action === "ignore") {
    log(`No reply needed for ${name}: ${decision.reason}`);
    return;
  }

  for (const [i, text] of decision.messages.entries()) {
    await chat.sendStateTyping();
    // Type at a human pace: ~5 chars/sec, between 2 and 12 seconds
    await sleep(Math.min(12000, Math.max(2000, text.length * 200)) + Math.random() * 1500);
    if ((takeoverUntil.get(chatId) || 0) > Date.now()) break;
    botSent.add(`${chatId}|${text}`);
    await client.sendMessage(chatId, text);
    if (i < decision.messages.length - 1) await sleep(800 + Math.random() * 1500);
  }
  await chat.clearState().catch(() => {});
  sentLog.set(chatId, [...recent, Date.now()]);
  log(`→ ${name}: ${decision.messages.join(" | ")}`);
  if (config.notifySelfOnReply) {
    toSelf(`🤖 Replied to *${name}*\nThey: "${query.slice(0, 200)}"\nBot: "${decision.messages.join(" / ")}"\nVibe: ${decision.reason}`);
  }
}

async function handleCommand(text) {
  const [cmd, ...args] = text.split(/\s+/);
  const arg = normalizeNumber(args[0]);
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
    case "/status": {
      const s = getState();
      return toSelf(
        `🤖 ${s.paused ? "PAUSED" : "ON"} · mode: ${s.mode} · AI: ${describeAI()}\n` +
          `Allowlist: ${s.allowlist.join(", ") || "(empty)"}\nBlocklist: ${s.blocklist.join(", ") || "(empty)"}\n` +
          `Past examples loaded: ${history.pairs.length}` +
          (recentSkips.length ? `\n\nRecently skipped:\n${recentSkips.join("\n")}` : "")
      );
    }
    default:
      return toSelf(
        "Commands:\n/pause · /resume · /status\n/allow 07… · /remove 07…\n/block 07… · /unblock 07…\n/mode allowlist | contacts"
      );
  }
}

log("Starting WhatsApp...");
client.initialize();
