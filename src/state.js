// Settings you change from your phone (commands in "Message yourself"), saved to data/state.json.
// Your .env lists always count: commands only add to or remove from them, so editing
// ALLOWLIST / BLOCKLIST in .env still works after you've used /allow or /block.
import fs from "node:fs";
import { config } from "./config.js";

let saved = { paused: false, mode: null, added: [], removed: [], blocked: [], unblocked: [] };
try {
  if (fs.existsSync(config.stateFile)) {
    const s = JSON.parse(fs.readFileSync(config.stateFile, "utf8"));
    saved = { ...saved, ...s };
    // older versions saved the whole lists
    if (Array.isArray(s.allowlist)) saved.added = [...new Set([...saved.added, ...s.allowlist])];
    if (Array.isArray(s.blocklist)) saved.blocked = [...new Set([...saved.blocked, ...s.blocklist])];
    delete saved.allowlist;
    delete saved.blocklist;
  }
} catch {}

const uniq = (a) => [...new Set(a)];

/** The effective settings right now. */
export function getState() {
  return {
    paused: saved.paused,
    mode: saved.mode || config.replyMode,
    allowlist: uniq([...config.allowlist, ...saved.added]).filter((n) => !saved.removed.includes(n)),
    blocklist: uniq([...config.blocklist, ...saved.blocked]).filter((n) => !saved.unblocked.includes(n)),
  };
}

function save() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(config.stateFile, JSON.stringify(saved, null, 2));
}

const without = (a, n) => a.filter((x) => x !== n);

export const setPaused = (paused) => { saved.paused = paused; save(); };
export const setMode = (mode) => { saved.mode = mode; save(); };
export const allow = (n) => { saved.added = uniq([...saved.added, n]); saved.removed = without(saved.removed, n); save(); };
export const disallow = (n) => { saved.removed = uniq([...saved.removed, n]); saved.added = without(saved.added, n); save(); };
export const block = (n) => { saved.blocked = uniq([...saved.blocked, n]); saved.unblocked = without(saved.unblocked, n); save(); };
export const unblock = (n) => { saved.unblocked = uniq([...saved.unblocked, n]); saved.blocked = without(saved.blocked, n); save(); };
