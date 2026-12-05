// Try the bot in your terminal before connecting WhatsApp.
//   npm run test-reply              (pretend to be a stranger)
//   npm run test-reply -- "Brian"   (pretend to be someone from your exported chats)
//   npm run test-reply -- "Brian" 0712345678   (also use the profile you wrote for that number)

import fs from "node:fs";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { config } from "../src/config.js";
import { HistoryIndex } from "../src/retrieval.js";
import { decideReply } from "../src/brain.js";
import { describeAI } from "../src/ai.js";
import { profileText } from "../src/profiles.js";

const history = HistoryIndex.load();
const contactName = process.argv[2] || "Friend";
const profile = process.argv[3] ? profileText(process.argv[3]) : "";
const myName =
  config.myName ||
  (fs.existsSync(config.historyFile) ? JSON.parse(fs.readFileSync(config.historyFile, "utf8")).me : "") ||
  "me";
const transcript = [];
const rl = readline.createInterface({ input: stdin, output: stdout });

console.log(`Chatting with your bot as "${contactName}". It replies as "${myName}" using ${describeAI()}. Ctrl+C to quit.`);
if (process.argv[3]) console.log(profile ? `Using your profile for ${process.argv[3]}:\n${profile}\n` : `(No profile saved for ${process.argv[3]} yet.)\n`);
console.log(`To double text, separate messages with " // ", e.g.  uko wapi? // pia umekula?\n`);
while (true) {
  const text = await rl.question(`${contactName}: `);
  if (!text.trim()) continue;
  const time = new Date().toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" });
  for (const part of text.split(" // ").map((t) => t.trim()).filter(Boolean)) {
    transcript.push({ who: "them", text: part, time, id: `t${transcript.length}` });
  }
  const d = await decideReply({
    myName,
    contactName,
    transcript: transcript.slice(-20),
    similar: history.search(text, 8, contactName),
    withPerson: history.fromChat(contactName, 6),
    profile,
  });
  if (d.action === "reply") {
    for (const m of d.messages) {
      const quote = m.quoteId ? `  ↩️ replying to "${m.quoted.slice(0, 50)}"\n` : "";
      console.log(`${quote}${myName} (bot): ${m.text}`);
      transcript.push({ who: "me", text: m.text, time, id: `t${transcript.length}` });
    }
  } else {
    console.log(`   [${d.action.toUpperCase()}] ${d.reason}`);
  }
}
