import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const PROVIDERS = {
  claude: "",
  openrouter: "https://openrouter.ai/api/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  groq: "https://api.groq.com/openai/v1",
  ollama: "http://localhost:11434/v1",
  openai: "https://api.openai.com/v1",
  custom: "",
};
const provider = (process.env.AI_PROVIDER || "claude").trim().toLowerCase();
if (!(provider in PROVIDERS)) {
  throw new Error(`AI_PROVIDER="${provider}" isn't supported. Use one of: ${Object.keys(PROVIDERS).join(", ")}`);
}
const aiModel = (process.env.AI_MODEL || "").trim();

const countryCode = (process.env.COUNTRY_CODE || "254").replace(/\D/g, "");

/** "0712 345 678", "+254712345678", "712345678" -> "254712345678" */
export function normalizeNumber(n) {
  let d = String(n || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0") && d.length === 10) d = countryCode + d.slice(1);
  else if (d.length === 9 && /^[17]/.test(d) && countryCode === "254") d = countryCode + d;
  return d;
}

const list = (v) =>
  (v || "")
    .split(",")
    .map(normalizeNumber)
    .filter(Boolean);

export const config = {
  root,
  chatsDir: path.join(root, "chats"),
  profilesDir: path.join(root, "profiles"),
  aboutFile: path.join(root, "data", "about-sources.json"),
  dataDir: path.join(root, "data"),
  historyFile: path.join(root, "data", "history.json"),
  statsFile: path.join(root, "data", "style-stats.json"),
  styleFile: path.join(root, "data", "style.md"),
  stateFile: path.join(root, "data", "state.json"),
  logFile: path.join(root, "data", "replies.log.jsonl"),
  // WhatsApp login is saved here (not a hidden folder, so snap Chromium on ARM servers can use it)
  sessionDir: path.join(root, "wa-session"),

  // Leave empty to use the Chrome that npm installs. On ARM servers (Oracle Ampere) set /snap/bin/chromium
  chromePath: (process.env.CHROME_PATH || "").trim(),
  // Your own number (e.g. 254712345678): log in with an 8-character code instead of scanning a QR
  pairPhone: normalizeNumber(process.env.PAIR_PHONE),

  // Which AI writes the replies
  ai: {
    provider,
    model: provider === "claude" ? aiModel || process.env.CLAUDE_MODEL || "claude-opus-5-5" : aiModel,
    apiKey: (process.env.AI_API_KEY || "").trim(),
    baseUrl: (process.env.AI_BASE_URL || "").trim() || PROVIDERS[provider],
  },
  // Claude model (used when AI_PROVIDER=claude)
  model: aiModel && provider === "claude" ? aiModel : process.env.CLAUDE_MODEL || "claude-opus-5-5",
  effort: process.env.CLAUDE_EFFORT || "low",

  myName: (process.env.MY_NAME || "").trim(),
  // Your names/usernames on other platforms, to spot your messages in their exports
  myNames: [process.env.MY_NAME, ...(process.env.MY_NAMES || "").split(",")]
    .map((s) => (s || "").trim().toLowerCase())
    .filter(Boolean),
  timezone: process.env.TIMEZONE || "Africa/Nairobi",

  countryCode,
  replyMode: process.env.REPLY_MODE || "allowlist",
  allowlist: list(process.env.ALLOWLIST),
  blocklist: list(process.env.BLOCKLIST),

  debounceMs: Number(process.env.DEBOUNCE_SECONDS || 12) * 1000,
  takeoverMs: Number(process.env.TAKEOVER_MINUTES || 45) * 60 * 1000,
  maxRepliesPerHour: Number(process.env.MAX_REPLIES_PER_HOUR || 15),
  notifySelfOnReply: (process.env.NOTIFY_SELF_ON_REPLY || "true") === "true",
};
