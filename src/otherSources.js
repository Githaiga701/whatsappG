// Reads data exports from your other accounts (put them in ./profiles, as folders or .zip files):
//
//   Instagram  - "Download your information" (format: JSON)   -> DMs, captions, comments, bio
//   Facebook   - "Download your information" (format: JSON)   -> Messenger chats, posts, profile info
//   Messenger  - end-to-end encrypted chats download (JSON)    -> chats
//   Telegram   - Telegram Desktop "Export chat history" (JSON) -> chats, bio
//   X/Twitter  - "Download an archive of your data"            -> tweets, DMs, bio
//
// Everything is turned into the same shape as WhatsApp chats so the importer can use it.

import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";

const MAX_FILE = 80 * 1024 * 1024;

/** Lists every .json/.js file inside folders and zips under `dir`, without unpacking media. */
function listFiles(dir) {
  const out = [];
  const walk = (p, label) => {
    for (const f of fs.readdirSync(p)) {
      const full = path.join(p, f);
      const name = `${label}/${f}`;
      const st = fs.statSync(full);
      if (st.isDirectory()) walk(full, name);
      else if (/\.zip$/i.test(f)) {
        try {
          for (const e of new AdmZip(full).getEntries()) {
            if (!e.isDirectory && /\.(json|js)$/i.test(e.entryName) && e.header.size < MAX_FILE) {
              out.push({ name: `${name}/${e.entryName}`, read: () => e.getData().toString("utf8") });
            }
          }
        } catch (err) {
          console.warn(`  ! Couldn't open ${f}: ${err.message}`);
        }
      } else if (/\.(json|js)$/i.test(f) && st.size < MAX_FILE) {
        out.push({ name, read: () => fs.readFileSync(full, "utf8") });
      }
    }
  };
  if (fs.existsSync(dir)) walk(dir, "");
  return out;
}

const readJson = (file) => {
  try {
    let t = file.read();
    if (file.name.endsWith(".js")) t = t.slice(t.indexOf("=") + 1); // X archive: window.YTD.x.part0 = [...]
    return JSON.parse(t);
  } catch {
    return null;
  }
};

// Meta (Instagram/Facebook) exports store UTF-8 text as Latin-1 escapes ("Ã°Â\u009f..."). Fix it.
function fixMeta(s) {
  if (typeof s !== "string" || !/[\u0080-ÿ]/.test(s) || /[^\u0000-ÿ]/.test(s)) return s;
  try {
    const fixed = Buffer.from(s, "latin1").toString("utf8");
    return fixed.includes("�") ? s : fixed;
  } catch {
    return s;
  }
}

const META_SKIP = [
  /sent an attachment\.?$/i,
  /^liked a message$/i,
  /reacted .{1,8} to (your|a) message/i,
  /^(you )?(called|missed a (video )?call|started a (video )?(chat|call))/i,
  /(video chat|call) ended\.?$/i,
  /unsent a message|this message was unsent/i,
  /^(replied to|reacted to|mentioned you in) (your|their) story$/i,
  /^https?:\/\/\S+$/,
];
const cleanLinks = (t) => t.replace(/https?:\/\/t\.co\/\S+/g, "").trim();

function mostCommon(convos, field = "participants") {
  const counts = new Map();
  for (const c of convos) for (const p of new Set(c[field])) counts.set(p, (counts.get(p) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/**
 * @param {string} dir  folder with the exports
 * @param {string[]} myNames  your names/usernames on those platforms (MY_NAMES), lowercase
 */
export function loadOtherSources(dir, myNames = []) {
  const files = listFiles(dir);
  const conversations = [];
  const about = { bios: [], facts: [], posts: [] };
  const found = new Map();
  const bump = (k, n = 1) => found.set(k, (found.get(k) || 0) + n);
  const profileNames = new Set(); // your names as shown on your own profiles in the exports
  const isMine = (name) => name && (myNames.includes(String(name).toLowerCase()) || profileNames.has(String(name).toLowerCase()));
  const addName = (n) => n && profileNames.add(String(n).toLowerCase());
  const post = (source, text, ts) => {
    text = cleanLinks(fixMeta(text || "")).trim();
    if (text.length > 2) about.posts.push({ source, text: text.slice(0, 400), ts: ts || 0 });
  };

  // ---------- Meta message threads (Instagram DMs, Facebook Messenger) ----------
  const metaThreads = new Map(); // folder -> { source, title, participants, messages }
  // ---------- X archive pieces ----------
  let xAccount = null;
  const xDms = [];
  // ---------- Telegram ----------
  const tgExports = [];

  for (const f of files) {
    const lower = f.name.toLowerCase();
    const isInsta = /instagram/.test(lower);
    const source = isInsta ? "instagram" : "facebook";

    if (/\/messages\/[^/]+\/[^/]+\/message_\d+\.json$/.test(lower)) {
      const j = readJson(f);
      if (!j?.messages) continue;
      const key = f.name.replace(/\/message_\d+\.json$/i, "");
      const t = metaThreads.get(key) || { source, title: fixMeta(j.title || ""), participants: (j.participants || []).map((p) => fixMeta(p.name)), messages: [] };
      t.messages.push(...j.messages);
      metaThreads.set(key, t);
      continue;
    }

    if (/(^|\/)data\/(tweets?|tweets-part\d+)\.js$/.test(lower)) {
      for (const { tweet } of readJson(f) || []) {
        if (!tweet?.full_text || tweet.full_text.startsWith("RT @")) continue;
        post("x", tweet.full_text.replace(/^(@\w+\s+)+/, ""), Date.parse(tweet.created_at));
        bump("X posts");
      }
      continue;
    }
    if (/(^|\/)data\/account\.js$/.test(lower)) { xAccount = readJson(f)?.[0]?.account || xAccount; continue; }
    if (/(^|\/)data\/profile\.js$/.test(lower)) {
      const bio = readJson(f)?.[0]?.profile?.description?.bio;
      if (bio) about.bios.push({ source: "x", text: bio });
      continue;
    }
    if (/(^|\/)data\/direct-messages(-part\d+)?\.js$/.test(lower)) { xDms.push(...(readJson(f) || [])); continue; }

    if (!lower.endsWith(".json")) continue;
    const base = path.basename(lower);

    // Instagram profile
    if (base === "personal_information.json") {
      const m = readJson(f)?.profile_user?.[0]?.string_map_data;
      if (m) {
        if (m.Bio?.value) about.bios.push({ source: "instagram", text: fixMeta(m.Bio.value) });
        if (m.Name?.value) about.facts.push(`Instagram name: ${fixMeta(m.Name.value)}`);
        addName(fixMeta(m.Name?.value));
        addName(m.Username?.value);
      }
      continue;
    }
    // Instagram posts & reels
    if (isInsta && /(^|\/)(posts_\d+|reels)\.json$/.test(lower)) {
      const j = readJson(f);
      const items = Array.isArray(j) ? j : j?.ig_reels_media || [];
      for (const it of items) {
        post("instagram", it.title || it.media?.[0]?.title, (it.creation_timestamp || it.media?.[0]?.creation_timestamp) * 1000);
        bump("Instagram posts");
      }
      continue;
    }
    // Instagram comments you wrote
    if (isInsta && /comments.*\.json$/.test(base)) {
      const j = readJson(f);
      const items = Array.isArray(j) ? j : j?.comments_media_comments || j?.comments_reels_comments || [];
      for (const it of items) {
        const c = it.string_map_data?.Comment?.value;
        if (c) { post("instagram", c, (it.string_map_data?.Time?.timestamp || 0) * 1000); bump("Instagram comments"); }
      }
      continue;
    }
    // Facebook posts
    if (!isInsta && /^your_posts.*\.json$/.test(base)) {
      for (const it of readJson(f) || []) {
        const text = it.data?.find((d) => d.post)?.post;
        if (text) { post("facebook", text, it.timestamp * 1000); bump("Facebook posts"); }
      }
      continue;
    }
    // Facebook profile
    if (base === "profile_information.json") {
      const p = readJson(f)?.profile_v2;
      if (p) {
        const add = (label, v) => v && about.facts.push(`${label}: ${fixMeta(v)}`);
        add("Facebook name", p.name?.full_name);
        addName(fixMeta(p.name?.full_name));
        add("Lives in", p.current_city?.name);
        add("From", p.hometown?.name);
        for (const e of p.education_experiences || []) add("Studied at", e.name);
        for (const w of p.work_experiences || []) add("Worked at", [w.title, w.employer].filter(Boolean).join(" at "));
        if (p.intro_bio) about.bios.push({ source: "facebook", text: fixMeta(p.intro_bio) });
      }
      continue;
    }

    // Shape-based: Telegram and Messenger end-to-end-encrypted downloads
    if (base === "result.json" || /telegram/.test(lower) || /messenger|e2ee|secure/.test(lower) || !/\/(your_|logged_|security|apps_and|ads_|preferences|connections)/.test(lower)) {
      const j = readJson(f);
      if (!j || typeof j !== "object") continue;
      if (j.chats?.list || (Array.isArray(j.messages) && j.messages.some((m) => "date_unixtime" in m))) {
        tgExports.push(j);
      } else if (Array.isArray(j.messages) && j.messages.some((m) => "senderName" in m)) {
        // Messenger E2EE format
        conversations.push({
          chat: j.threadName || j.participants?.find((p) => !isMine(p)) || "Messenger chat",
          source: "messenger",
          participants: j.participants || [],
          isGroup: (j.participants || []).length > 2,
          msgs: j.messages
            .filter((m) => m.text && !m.isUnsent && !META_SKIP.some((re) => re.test(m.text)))
            .map((m) => ({ sender: m.senderName, text: m.text.trim(), ts: m.timestamp }))
            .sort((a, b) => a.ts - b.ts),
        });
        bump("Messenger chats");
      }
    }
  }

  // ---- finish Meta threads ----
  for (const t of metaThreads.values()) {
    const msgs = t.messages
      .filter((m) => typeof m.content === "string")
      .map((m) => ({ sender: fixMeta(m.sender_name), text: fixMeta(m.content).trim(), ts: m.timestamp_ms }))
      .filter((m) => m.text && !META_SKIP.some((re) => re.test(m.text)))
      .sort((a, b) => a.ts - b.ts);
    if (!msgs.length) continue;
    conversations.push({
      chat: t.title || t.participants.join(", "),
      source: t.source,
      participants: t.participants,
      isGroup: t.participants.length > 2,
      msgs,
    });
    bump(t.source === "instagram" ? "Instagram DM threads" : "Messenger threads");
  }

  // ---- Telegram ----
  for (const j of tgExports) {
    const myId = j.personal_information?.user_id ? `user${j.personal_information.user_id}` : null;
    const pi = j.personal_information;
    if (pi?.bio) about.bios.push({ source: "telegram", text: pi.bio });
    addName([pi?.first_name, pi?.last_name].filter(Boolean).join(" "));
    if (pi?.first_name) about.facts.push(`Telegram name: ${[pi.first_name, pi.last_name].filter(Boolean).join(" ")}`);
    const chats = j.chats?.list || [j];
    for (const c of chats) {
      if (!["personal_chat", "private_group", "private_supergroup"].includes(c.type)) continue;
      const msgs = (c.messages || [])
        .filter((m) => m.type === "message")
        .map((m) => {
          const text = Array.isArray(m.text) ? m.text.map((x) => (typeof x === "string" ? x : x.text || "")).join("") : m.text || "";
          return { sender: myId && m.from_id === myId ? "__me__" : m.from || m.from_id, text: text.trim(), ts: Number(m.date_unixtime) * 1000 || Date.parse(m.date) };
        })
        .filter((m) => m.text);
      if (!msgs.length) continue;
      conversations.push({
        chat: c.name || "Telegram chat",
        source: "telegram",
        participants: [...new Set(msgs.map((m) => m.sender))],
        isGroup: c.type !== "personal_chat",
        me: myId ? "__me__" : undefined,
        msgs,
      });
      bump("Telegram chats");
    }
  }

  // ---- X DMs ----
  if (xDms.length) {
    const myId = xAccount?.accountId;
    for (const { dmConversation: conv } of xDms) {
      if (!conv?.messages) continue;
      const msgs = conv.messages
        .map((m) => m.messageCreate)
        .filter((m) => m?.text)
        .map((m) => ({ sender: m.senderId === myId ? "__me__" : `x:${m.senderId}`, text: cleanLinks(m.text), ts: Date.parse(m.createdAt) }))
        .filter((m) => m.text)
        .sort((a, b) => a.ts - b.ts);
      if (!msgs.length) continue;
      conversations.push({ chat: "X DM", source: "x", participants: [...new Set(msgs.map((m) => m.sender))], isGroup: false, me: myId ? "__me__" : undefined, msgs });
      bump("X DM threads");
    }
  }
  if (xAccount) about.facts.push(`X username: @${xAccount.username}${xAccount.accountDisplayName ? ` (${xAccount.accountDisplayName})` : ""}`);

  // ---- work out which sender is YOU, per platform ----
  const bySource = new Map();
  for (const c of conversations) bySource.set(c.source, [...(bySource.get(c.source) || []), c]);
  const unknown = [];
  for (const [source, convos] of bySource) {
    const named = convos.flatMap((c) => c.participants).find(isMine);
    const guess = named || (convos.length >= 2 ? mostCommon(convos) : null);
    for (const c of convos) {
      c.me = c.me || guess;
      if (!c.me) unknown.push(c);
    }
    if (!named && !convos[0].me?.startsWith?.("__")) {
      console.log(`  ${source}: guessed that you are "${guess || "?"}". If wrong, add your ${source} name to MY_NAMES in .env.`);
    }
  }

  about.posts.sort((a, b) => b.ts - a.ts);
  return {
    conversations: conversations.filter((c) => c.me),
    about,
    found,
    skipped: unknown.length,
  };
}
