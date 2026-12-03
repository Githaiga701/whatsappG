// Settings you can change from your phone (via commands in "Message yourself"), saved to disk.
import fs from "node:fs";
import { config } from "./config.js";

const defaults = {
  paused: false,
  mode: config.replyMode,
  allowlist: config.allowlist,
  blocklist: config.blocklist,
};

let state = { ...defaults };
try {
  if (fs.existsSync(config.stateFile)) state = { ...defaults, ...JSON.parse(fs.readFileSync(config.stateFile, "utf8")) };
} catch {}

export const getState = () => state;

export function setState(patch) {
  state = { ...state, ...patch };
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(config.stateFile, JSON.stringify(state, null, 2));
  return state;
}
