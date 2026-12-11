// Checks your setup and makes one real AI call, without touching WhatsApp.
//   npm run doctor

import fs from "node:fs";
import path from "node:path";
import { config } from "../src/config.js";
import { getState } from "../src/state.js";
import { findBrowser } from "../src/browser.js";
import { describeAI } from "../src/ai.js";
import { HistoryIndex } from "../src/retrieval.js";
import { decideReply } from "../src/brain.js";
import { canTranscribe } from "../src/transcribe.js";
import { listStickers } from "../src/stickers.js";

let problems = 0;
const ok = (m) => console.log(`  ✅ ${m}`);
const warn = (m) => console.log(`  ⚠️  ${m}`);
const bad = (m) => { problems++; console.log(`  ❌ ${m}`); };

console.log(`\nNode ${process.version} on ${process.platform}\n`);

console.log("Settings (.env)");
if (fs.existsSync(path.join(config.root, ".env"))) ok(".env found");
else bad(".env missing: copy .env.example to .env and fill it in");

const s = getState();
if (s.paused) warn("Bot is PAUSED (send /resume in Message yourself)");
if (s.mode === "allowlist") {
  if (s.allowlist.length) ok(`Allowlist: ${s.allowlist.join(", ")}`);
  else bad("ALLOWLIST is empty, so the bot won't reply to anyone");
  const odd = s.allowlist.filter((n) => n.length < 11 || n.length > 15);
  if (odd.length) warn(`These don't look like full numbers: ${odd.join(", ")} (use 0712345678 or 254712345678)`);
} else ok(`Mode: ${s.mode} (replies to anyone saved in your contacts)`);
if (s.blocklist.length) ok(`Blocklist: ${s.blocklist.join(", ")}`);

console.log("\nAI");
console.log(`  Using ${describeAI()}`);
if (config.ai.provider === "claude") {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) ok("Claude API key is set");
  else warn("ANTHROPIC_API_KEY is empty (fine only if you signed in with `ant auth login`)");
} else {
  if (!config.ai.model) bad("AI_MODEL is empty (run `npm run models` to see names)");
  if (!config.ai.apiKey && config.ai.provider !== "ollama") bad("AI_API_KEY is empty");
}

console.log("\nYour data");
const history = HistoryIndex.load();
if (history.pairs.length) ok(`${history.pairs.length} past reply examples (data/history.json)`);
else bad("No reply examples: put chats in chats/ and run `npm run import`");
if (fs.existsSync(config.styleFile)) ok("Style guide found (data/style.md)");
else warn("No data/style.md yet: run `npm run profile` (the bot works without it, but sounds less like you)");
const myName = config.myName || (fs.existsSync(config.historyFile) ? JSON.parse(fs.readFileSync(config.historyFile, "utf8")).me : "") || "me";
ok(`Replying as "${myName}"`);
if (history.liveCount) ok(`${history.liveCount} replies learned from you live`);
if (history.syncedCount) ok(`${history.syncedCount} examples read from your chats while the bot ran`);
else if (config.syncHistory) ok("Learning from your chats: on (starts after the bot goes live)");

console.log("\nVoice notes, photos, stickers");
if (canTranscribe()) ok(`Voice notes: on (${config.transcribe.provider}, ${config.transcribe.model})`);
else if (config.transcribe.provider === "off") ok("Voice notes: off (TRANSCRIBE_PROVIDER=off)");
else warn("Voice notes: off. Get a free key at https://console.groq.com/keys and set TRANSCRIBE_API_KEY in .env");
ok(`Photos and stickers: ${config.seeImages ? "described by your AI (needs a model that can see images)" : "off (SEE_IMAGES=false)"}`);
ok(`Saved stickers: ${listStickers().length}${listStickers().length ? "" : " (forward stickers to Message yourself to save them)"}`);

console.log("\nBrowser");
const b = findBrowser();
if (b) ok(b);
else bad("No browser found");

console.log("\nWhatsApp login");
if (fs.existsSync(config.sessionDir)) ok("Saved login found (wa-session/)");
else warn("Not linked yet: `npm start` will show a QR code or pairing code");

console.log("\nTest reply (one real AI call)");
try {
  const started = Date.now();
  const d = await decideReply({
    myName,
    contactName: "Test Friend",
    transcript: [{ who: "them", text: "niaje, uko aje leo?", time: "10:00" }],
    similar: history.search("niaje uko aje", 8),
    withPerson: [],
  });
  ok(`AI answered in ${((Date.now() - started) / 1000).toFixed(1)}s → ${d.action}: ${JSON.stringify(d.messages.map((m) => m.text))} (${d.reason})`);
} catch (e) {
  bad(`AI call failed: ${e.message}`);
}

console.log(problems ? `\n${problems} problem(s) to fix above.\n` : "\nEverything looks good. Run `npm start` (or `pm2 restart whatsapp-bot`).\n");
process.exit(problems ? 1 : 0);
