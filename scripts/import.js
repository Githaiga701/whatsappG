// Reads every exported chat in ./chats (.txt or .zip), works out which messages are yours,
// and builds:
//   data/history.json      -> (what they said -> what you replied) pairs, used to find examples
//   data/style-stats.json  -> numbers about how you text (length, emojis, words...)
//
// Usage:  npm run import
//         MY_NAME="Gideon" npm run import     (if auto-detect picks the wrong person)

import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";
import { config } from "../src/config.js";
import { parseExport, chatNameFromFile } from "../src/parseExport.js";

const SESSION_GAP = 6 * 60 * 60 * 1000; // >6h silence = new conversation
const CONTEXT_TURNS = 4;
const GROUP_REPLY_GAP = 5 * 60 * 1000; // in groups, only count it as a reply if you answered within 5 min

function readChats() {
  if (!fs.existsSync(config.chatsDir)) return [];
  const out = [];
  for (const f of fs.readdirSync(config.chatsDir)) {
    const full = path.join(config.chatsDir, f);
    if (/\.txt$/i.test(f)) {
      out.push({ chat: chatNameFromFile(f), raw: fs.readFileSync(full, "utf8") });
    } else if (/\.zip$/i.test(f)) {
      const zip = new AdmZip(full);
      const entry = zip.getEntries().find((e) => /\.txt$/i.test(e.entryName));
      if (entry) out.push({ chat: chatNameFromFile(f), raw: entry.getData().toString("utf8") });
    }
  }
  return out;
}

function detectMe(chats) {
  // You are the one sender who shows up in (almost) every chat.
  const files = new Map(), counts = new Map();
  for (const c of chats) {
    for (const s of new Set(c.msgs.map((m) => m.sender))) files.set(s, (files.get(s) || 0) + 1);
    for (const m of c.msgs) counts.set(m.sender, (counts.get(m.sender) || 0) + 1);
  }
  const ranked = [...files.entries()].sort((a, b) => b[1] - a[1] || counts.get(b[0]) - counts.get(a[0]));
  return { guess: ranked[0]?.[0], ranked: ranked.slice(0, 5).map(([s, n]) => `${s} (in ${n} chats, ${counts.get(s)} msgs)`) };
}

/** Collapse consecutive messages by the same person into one "turn". */
function toTurns(msgs, me) {
  const turns = [];
  for (const m of msgs) {
    const who = m.sender === me ? "me" : "them";
    const last = turns[turns.length - 1];
    if (last && last.name === m.sender && m.ts - last.end < 10 * 60 * 1000) {
      last.lines.push(m.text);
      last.end = m.ts;
    } else {
      turns.push({ who, name: m.sender, lines: [m.text], start: m.ts, end: m.ts });
    }
  }
  return turns;
}

const EMOJI = /\p{Extended_Pictographic}/gu;

function main() {
  const chats = readChats().map((c) => ({ ...c, msgs: parseExport(c.raw) })).filter((c) => c.msgs.length);
  if (!chats.length) {
    console.error(`No chats found. Put your exported WhatsApp chats (.txt or .zip) in:\n  ${config.chatsDir}`);
    process.exit(1);
  }

  const { guess, ranked } = detectMe(chats);
  const me = config.myName || guess;
  console.log(`Found ${chats.length} chats. Senders appearing in the most chats:\n  - ${ranked.join("\n  - ")}`);
  console.log(`\nTreating "${me}" as YOU. If that's wrong, set MY_NAME in .env and run again.\n`);

  const pairs = [];
  let groupPairs = 0;
  const myLines = [];
  const turnSizes = [];

  for (const c of chats) {
    const isGroup = new Set(c.msgs.map((m) => m.sender)).size > 2;
    const turns = toTurns(c.msgs, me);
    for (let i = 0; i < turns.length; i++) {
      const t = turns[i];
      if (t.who !== "me") continue;
      myLines.push(...t.lines);
      turnSizes.push(t.lines.length);
      // Context: previous turns in the same session
      const ctx = [];
      for (let j = i - 1; j >= 0 && ctx.length < CONTEXT_TURNS; j--) {
        if (turns[j + 1].start - turns[j].end > SESSION_GAP) break;
        ctx.unshift({ who: turns[j].who, name: turns[j].name, text: turns[j].lines.join("\n") });
      }
      if (!ctx.length || ctx[ctx.length - 1].who !== "them") continue; // only real replies
      // Busy groups: if you answered much later, you probably weren't replying to the last message
      if (isGroup && t.start - turns[i - 1].end > GROUP_REPLY_GAP) continue;
      if (isGroup) groupPairs++;
      pairs.push({
        chat: c.chat,
        group: isGroup,
        context: ctx,
        prompt: ctx.filter((x) => x.who === "them").slice(-2).map((x) => x.text).join("\n"),
        reply: t.lines.join("\n"),
        ts: t.start,
      });
    }
  }

  if (!myLines.length) {
    console.error(`No messages from "${me}" found. Set MY_NAME in .env to your name exactly as it appears in the chats.`);
    process.exit(1);
  }

  // ---- style stats ----
  const words = myLines.map((l) => l.split(/\s+/).filter(Boolean).length);
  const emojiCounts = new Map(), wordCounts = new Map();
  for (const l of myLines) {
    for (const e of l.match(EMOJI) || []) emojiCounts.set(e, (emojiCounts.get(e) || 0) + 1);
    for (const w of l.toLowerCase().match(/[\p{L}']+/gu) || []) wordCounts.set(w, (wordCounts.get(w) || 0) + 1);
  }
  const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
  const pct = (f) => Math.round((100 * myLines.filter(f).length) / myLines.length);
  const sorted = [...words].sort((a, b) => a - b);

  const stats = {
    me,
    messagesFromYou: myLines.length,
    replyExamples: pairs.length,
    replyExamplesFromGroups: groupPairs,
    medianWordsPerMessage: sorted[Math.floor(sorted.length / 2)],
    averageMessagesPerTurn: +(turnSizes.reduce((a, b) => a + b, 0) / turnSizes.length).toFixed(1),
    percentStartingLowercase: pct((l) => /^\p{Ll}/u.test(l)),
    percentEndingWithPeriod: pct((l) => /\.$/.test(l)),
    percentWithEmoji: pct((l) => /\p{Extended_Pictographic}/u.test(l)),
    topEmojis: top(emojiCounts, 12),
    mostUsedWords: top(wordCounts, 80),
  };

  // Random sample of your own messages (for the style profile step)
  const sample = [...myLines].filter((l) => l.length > 1).sort(() => Math.random() - 0.5).slice(0, 400);

  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(config.historyFile, JSON.stringify({ me, pairs }, null, 0));
  fs.writeFileSync(config.statsFile, JSON.stringify({ ...stats, sample }, null, 2));

  console.log(`Your messages:          ${stats.messagesFromYou}`);
  console.log(`Reply examples learned: ${stats.replyExamples}  (${groupPairs} from group chats)`);
  console.log(`Median words/message:   ${stats.medianWordsPerMessage}`);
  console.log(`Top emojis:             ${stats.topEmojis.join(" ") || "(none)"}`);
  console.log(`\nSaved data/history.json and data/style-stats.json`);
  console.log(`Next: npm run profile   (has Claude write a description of how you text)`);
}

main();
