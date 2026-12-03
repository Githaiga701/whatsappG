// Small BM25 search over your past (their message -> your reply) pairs.
// Lets the bot look up "how did I reply last time someone said something like this?"

import fs from "node:fs";
import { config } from "./config.js";

const tokenize = (s) =>
  (s.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]+/gu) || []).filter((t) => t.length > 1);

export class HistoryIndex {
  constructor(pairs) {
    this.pairs = pairs;
    this.docs = pairs.map((p) => tokenize(p.prompt));
    this.avgLen = this.docs.reduce((s, d) => s + d.length, 0) / Math.max(1, this.docs.length);
    this.df = new Map();
    for (const d of this.docs) for (const t of new Set(d)) this.df.set(t, (this.df.get(t) || 0) + 1);
  }

  static load() {
    if (!fs.existsSync(config.historyFile)) return new HistoryIndex([]);
    const { pairs } = JSON.parse(fs.readFileSync(config.historyFile, "utf8"));
    return new HistoryIndex(pairs);
  }

  /** Top-k pairs most similar to `query`; pairs from `chatName` get a boost. */
  search(query, k = 8, chatName = "") {
    const q = [...new Set(tokenize(query))];
    if (!q.length || !this.pairs.length) return [];
    const N = this.docs.length, k1 = 1.4, b = 0.75;
    const wantChat = chatName.toLowerCase();
    const scored = [];
    for (let i = 0; i < N; i++) {
      const d = this.docs[i];
      let score = 0;
      for (const t of q) {
        const n = this.df.get(t);
        if (!n) continue;
        let tf = 0;
        for (const w of d) if (w === t) tf++;
        if (!tf) continue;
        const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
        score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * d.length) / this.avgLen)));
      }
      if (score > 0) {
        if (wantChat && this.pairs[i].chat.toLowerCase() === wantChat) score *= 1.5;
        if (this.pairs[i].group) score *= 0.7; // 1-on-1 replies are closer to what the bot does, prefer them
        scored.push([score, i]);
      }
    }
    scored.sort((x, y) => y[0] - x[0]);
    // avoid near-duplicate replies in the examples
    const seen = new Set(), out = [];
    for (const [, i] of scored) {
      const key = this.pairs[i].reply.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(this.pairs[i]);
      if (out.length >= k) break;
    }
    return out;
  }

  /** Recent exchanges with this specific person, to capture how you talk to *them*. */
  fromChat(chatName, k = 6) {
    if (!chatName) return [];
    const want = chatName.toLowerCase();
    return this.pairs.filter((p) => !p.group && p.chat.toLowerCase() === want).slice(-k);
  }
}
