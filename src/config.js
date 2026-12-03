import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const list = (v) =>
  (v || "")
    .split(",")
    .map((s) => s.replace(/[^\d]/g, ""))
    .filter(Boolean);

export const config = {
  root,
  chatsDir: path.join(root, "chats"),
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
  pairPhone: (process.env.PAIR_PHONE || "").replace(/[^\d]/g, ""),

  model: process.env.CLAUDE_MODEL || "claude-opus-5-5",
  effort: process.env.CLAUDE_EFFORT || "low",

  myName: (process.env.MY_NAME || "").trim(),
  timezone: process.env.TIMEZONE || "Africa/Nairobi",

  replyMode: process.env.REPLY_MODE || "allowlist",
  allowlist: list(process.env.ALLOWLIST),
  blocklist: list(process.env.BLOCKLIST),

  debounceMs: Number(process.env.DEBOUNCE_SECONDS || 12) * 1000,
  takeoverMs: Number(process.env.TAKEOVER_MINUTES || 45) * 60 * 1000,
  maxRepliesPerHour: Number(process.env.MAX_REPLIES_PER_HOUR || 15),
  notifySelfOnReply: (process.env.NOTIFY_SELF_ON_REPLY || "true") === "true",
};
