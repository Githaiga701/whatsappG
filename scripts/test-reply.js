// Try the bot in your terminal before connecting WhatsApp.
//   npm run test-reply              (pretend to be a stranger)
//   npm run test-reply -- "Brian"   (pretend to be someone from your exported chats)

import fs from "node:fs";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { config } from "../src/config.js";
import { HistoryIndex } from "../src/retrieval.js";
import { decideReply } from "../src/brain.js";
import { describeAI } from "../src/ai.js";

const history = HistoryIndex.load();
const contactName = process.argv[2] || "Friend";
const myName =
  config.myName ||
  (fs.existsSync(config.historyFile) ? JSON.parse(fs.readFileSync(config.historyFile, "utf8")).me : "") ||
  "me";
const transcript = [];
const rl = readline.createInterface({ input: stdin, output: stdout });

console.log(`Chatting with your bot as "${contactName}". It replies as "${myName}" using ${describeAI()}. Ctrl+C to quit.\n`);
while (true) {
  const text = await rl.question(`${contactName}: `);
  if (!text.trim()) continue;
  const time = new Date().toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" });
  transcript.push({ who: "them", text, time });
  const d = await decideReply({
    myName,
    contactName,
    transcript: transcript.slice(-20),
    similar: history.search(text, 8, contactName),
    withPerson: history.fromChat(contactName, 6),
  });
  if (d.action === "reply") {
    for (const m of d.messages) {
      console.log(`${myName} (bot): ${m}`);
      transcript.push({ who: "me", text: m, time });
    }
  } else {
    console.log(`   [${d.action.toUpperCase()}] ${d.reason}`);
  }
}
