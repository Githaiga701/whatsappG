// Profiles you write yourself about each person: who they are to you, what to call them,
// how to talk to them, what to avoid. The AI reads them before every reply to that person
// but never changes them (unlike the automatic notes in memory.js).
//
// Stored in data/people/profiles.json, keyed by phone number (or private ID):
//   { "254712345678": { "name": "Brian", "facts": ["My younger brother", "Call him Bro"], "updated": "..." } }
// Edit them from your phone with /profile, or edit the file by hand and restart the bot.

import fs from "node:fs";
import path from "node:path";
import { config, normalizeNumber } from "./config.js";

const file = () => path.join(config.peopleDir, "profiles.json");

function load() {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch {
    return {};
  }
}

function save(all) {
  fs.mkdirSync(config.peopleDir, { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(all, null, 2));
}

/** Turns "0712 345 678", "+254712345678" or a private ID into the key profiles are saved under. */
export const profileKey = (n) => normalizeNumber(n);

/**
 * The profile for whichever of these identifiers has one (phone number, private ID, chat ID).
 * @param {...string} ids
 * @returns {{key:string, name:string, facts:string[], updated:string} | null}
 */
export function getProfile(...ids) {
  const all = load();
  for (const id of ids) {
    const key = profileKey(String(id || "").split("@")[0]);
    if (key && all[key]?.facts?.length) return { key, name: "", ...all[key] };
  }
  return null;
}

/** A profile as text for the AI, or "" if there isn't one. */
export function profileText(...ids) {
  const p = getProfile(...ids);
  return p ? p.facts.map((f) => `- ${f}`).join("\n") : "";
}

export function listProfiles() {
  return Object.entries(load())
    .filter(([, p]) => p.facts?.length)
    .map(([key, p]) => ({ key, name: "", ...p }));
}

/** Adds one fact. Returns the updated profile. */
export function addFact(id, fact, name = "") {
  const key = profileKey(id);
  const all = load();
  const p = all[key] || { name: "", facts: [] };
  p.facts.push(fact.trim());
  if (name && !p.name) p.name = name;
  p.updated = new Date().toISOString();
  all[key] = p;
  save(all);
  return { key, ...p };
}

/** Removes fact number n (1-based). Returns the removed text, or "" if there was none. */
export function removeFact(id, n) {
  const key = profileKey(id);
  const all = load();
  const p = all[key];
  if (!p?.facts?.[n - 1]) return "";
  const [removed] = p.facts.splice(n - 1, 1);
  p.updated = new Date().toISOString();
  if (!p.facts.length) delete all[key];
  save(all);
  return removed;
}

/** Deletes the whole profile. */
export function clearProfile(id) {
  const key = profileKey(id);
  const all = load();
  if (!all[key]) return false;
  delete all[key];
  save(all);
  return true;
}

/** Fills in the person's name the first time the bot sees them, so /profile lists read nicely. */
export function rememberProfileName(id, name) {
  const key = profileKey(String(id || "").split("@")[0]);
  const all = load();
  if (!key || !all[key] || all[key].name || !name) return;
  all[key].name = name;
  save(all);
}
