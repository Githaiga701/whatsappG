// Reads every exported WhatsApp chat in ./chats (.txt or .zip) and any exports from your other
// accounts in ./profiles (Instagram, Facebook/Messenger, Telegram, X), works out which messages
// are yours, and builds:
//   data/history.json      -> (what they said -> what you replied) pairs, used to find examples
//   data/style-stats.json  -> numbers about how you text (length, emojis, words...)
//   data/about-sources.json -> your bios, posts and profile info (used by `npm run profile`)
//
// Usage:  npm run import
//         MY_NAME="Gideon" npm run import     (if auto-detect picks the wrong person)

import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";
import { config } from "../src/config.js";
import { parseExport, chatNameFromFile } from "../src/parseExport.js";
import { loadOtherSources } from "../src/otherSources.js";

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
  // `me` is your sender name in this particular chat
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
  const waChats = readChats().map((c) => ({ ...c, source: "whatsapp", msgs: parseExport(c.raw) })).filter((c) => c.msgs.length);

  let me = config.myName;
  if (waChats.length) {
    const { guess, ranked } = detectMe(waChats);
    me = me || guess;
    console.log(`WhatsApp: ${waChats.length} chats. Senders appearing in the most chats:\n  - ${ranked.join("\n  - ")}`);
    console.log(`Treating "${me}" as YOU. If that's wrong, set MY_NAME in .env and run again.\n`);
    for (const c of waChats) c.me = me;
  }

  // Other accounts
  let other = { conversations: [], about: { bios: [], facts: [], posts: [] }, found: new Map(), skipped: 0 };
  if (fs.existsSync(config.profilesDir) && fs.readdirSync(config.profilesDir).some((f) => !f.startsWith("."))) {
    console.log("Reading exports from other accounts in profiles/ ...");
    other = loadOtherSources(config.profilesDir, config.myNames);
    for (const [what, n] of other.found) console.log(`  ${what}: ${n}`);
    if (other.skipped) console.log(`  ! ${other.skipped} chats skipped: couldn't tell which sender is you. Add your names on those apps to MY_NAMES in .env.`);
    console.log();
  }

  const chats = [...waChats, ...other.conversations];
  if (!chats.length) {
    console.error(`No chats found. Put your exported WhatsApp chats (.txt or .zip) in:\n  ${config.chatsDir}\nand/or exports from other apps in:\n  ${config.profilesDir}`);
    process.exit(1);
  }
  me = me || other.about.facts.find((f) => / name: /.test(f))?.split(": ")[1] || "me";

  const pairs = [];
  let groupPairs = 0;
  const pairsBySource = {};
  const myLines = [];
  const turnSizes = [];

  for (const c of chats) {
    const isGroup = c.isGroup ?? new Set(c.msgs.map((m) => m.sender)).size > 2;
    const turns = toTurns(c.msgs, c.me);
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
      pairsBySource[c.source] = (pairsBySource[c.source] || 0) + 1;
      pairs.push({
        chat: c.chat,
        source: c.source,
        group: isGroup,
        context: ctx,
        prompt: ctx.filter((x) => x.who === "them").slice(-2).map((x) => x.text).join("\n"),
        reply: t.lines.join("\n"),
        ts: t.start,
      });
    }
  }

  if (!myLines.length) {
    console.error(`No messages from you found. Set MY_NAME (and MY_NAMES for other apps) in .env to your name exactly as it appears in the chats.`);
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
    replyExamplesBySource: pairsBySource,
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
  const { bios, facts, posts } = other.about;
  if (bios.length || facts.length || posts.length) {
    fs.writeFileSync(config.aboutFile, JSON.stringify({ bios, facts: [...new Set(facts)], posts: posts.slice(0, 500) }, null, 2));
  } else if (fs.existsSync(config.aboutFile)) {
    fs.unlinkSync(config.aboutFile);
  }

  console.log(`Your messages:          ${stats.messagesFromYou}`);
  console.log(`Reply examples learned: ${stats.replyExamples}  (${groupPairs} from group chats)`);
  console.log(`  by app:               ${Object.entries(pairsBySource).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  if (bios.length || posts.length || facts.length) console.log(`About you:              ${bios.length} bios, ${facts.length} profile facts, ${posts.length} posts/comments`);
  console.log(`Median words/message:   ${stats.medianWordsPerMessage}`);
  console.log(`Top emojis:             ${stats.topEmojis.join(" ") || "(none)"}`);
  console.log(`\nSaved data/history.json and data/style-stats.json`);
  console.log(`Next: npm run profile   (has the AI describe how you text${posts.length || bios.length ? " and who you are" : ""})`);
}

main();
