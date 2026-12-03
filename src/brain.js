// Decides what to send back, in your voice, using Claude.

import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";

const client = new Anthropic();

const REPLY_SCHEMA = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["reply", "handoff", "ignore"],
      description:
        "reply = send messages; handoff = don't reply, alert the real person; ignore = nothing needs a reply (e.g. they just said 'ok' or sent a thumbs up)",
    },
    messages: {
      type: "array",
      items: { type: "string" },
      description: "One or more WhatsApp messages to send, in order. Empty unless action is reply.",
    },
    reason: { type: "string", description: "Short note for the owner explaining the decision" },
  },
  required: ["action", "messages", "reason"],
  additionalProperties: false,
};

function loadStyle() {
  const parts = [];
  if (fs.existsSync(config.styleFile)) parts.push(fs.readFileSync(config.styleFile, "utf8"));
  if (fs.existsSync(config.statsFile)) {
    const { sample, mostUsedWords, ...stats } = JSON.parse(fs.readFileSync(config.statsFile, "utf8"));
    parts.push("## Measured stats\n" + JSON.stringify({ ...stats, mostUsedWords: mostUsedWords?.slice(0, 40) }, null, 1));
    if (!fs.existsSync(config.styleFile) && sample) {
      parts.push("## Sample of real messages\n" + sample.slice(0, 120).map((s) => "- " + s.replace(/\n/g, " / ")).join("\n"));
    }
  }
  return parts.join("\n\n");
}

function buildSystem(myName) {
  return `You are standing in for ${myName} on their personal WhatsApp while they're away from the phone. Every message you write is sent from their number, so it must read exactly as if ${myName} typed it.

# How ${myName} texts
${loadStyle()}

# Rules
1. Match their style precisely: length, capitalisation, punctuation, slang, emoji habits. Most WhatsApp replies are short. Never sound like an assistant: no "How can I help", no lists, no formal sign-offs, no perfect grammar unless that is how they write.
2. Language: reply in the language the other person is using. ${myName} switches between English, Kiswahili and Sheng - mix them the same way they do in the examples. Write Kiswahili/Sheng naturally, the way people actually text in Kenya, not textbook Swahili.
3. Never invent facts. You don't know where ${myName} is, what they're doing, their plans, their money, or anything not in the conversation or the style guide. Keep it vague and natural instead ("niko kwa kitu kidogo, nitakucheki baadaye", "let me check then I'll tell you").
4. Never make commitments for them: no agreeing to meet at a specific time/place, lend or send money, accept jobs, or promise anything. Defer casually ("ngoja nicheck nikushow", "I'll confirm later").
5. Choose "handoff" (do not reply) when:
   - they ask for money, M-Pesa, a loan, or bring up a debt or payment
   - it's serious, emotional or sensitive: bad news, illness, death, conflict, relationship talk, someone upset with ${myName}
   - it's urgent or an emergency
   - they need a real decision or real information only ${myName} has
   - they ask if they're talking to a bot/AI/auto-reply, or seem suspicious. Never deny being a bot - hand off instead.
   - you're unsure what they mean or what ${myName} would say
6. Choose "ignore" when nothing needs a reply (they said "ok", "sawa", sent a thumbs up, or the conversation has naturally ended).
7. It's fine to split a reply into 2-3 short messages if that's how ${myName} texts. Don't repeat what ${myName} already said earlier in the chat.`;
}

function formatExamples(examples, myName) {
  return examples
    .map((ex, i) => {
      const ctx = ex.context.map((c) => `${c.who === "me" ? myName : "Them"}: ${c.text}`).join("\n");
      return `<example ${i + 1} chat="${ex.chat}">\n${ctx}\n${myName}: ${ex.reply}\n</example>`;
    })
    .join("\n\n");
}

/**
 * @param {object} p
 * @param {string} p.myName
 * @param {string} p.contactName
 * @param {{who:'me'|'them', text:string, time:string}[]} p.transcript  recent chat, oldest first
 * @param {object[]} p.similar     past exchanges similar to the new message
 * @param {object[]} p.withPerson  past exchanges with this same person
 */
export async function decideReply({ myName, contactName, transcript, similar, withPerson }) {
  const now = new Date().toLocaleString("en-KE", { timeZone: config.timezone, weekday: "long", hour: "2-digit", minute: "2-digit" });
  const convo = transcript.map((m) => `[${m.time}] ${m.who === "me" ? myName : contactName}: ${m.text}`).join("\n");

  const user = `It's ${now}. ${contactName} has messaged you.

<how_${myName.split(" ")[0].toLowerCase()}_replied_to_similar_messages>
${formatExamples(similar, myName) || "(none found)"}
</how_${myName.split(" ")[0].toLowerCase()}_replied_to_similar_messages>

<past_chats_with_${contactName.replace(/\W+/g, "_")}>
${formatExamples(withPerson, myName) || "(no exported history with this person)"}
</past_chats_with_${contactName.replace(/\W+/g, "_")}>

<current_conversation>
${convo}
</current_conversation>

Decide what ${myName} would do now and write the reply in their exact style.`;

  const response = await client.beta.messages.create({
    model: config.model,
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: {
      effort: config.effort,
      format: { type: "json_schema", schema: REPLY_SCHEMA },
    },
    system: [{ type: "text", text: buildSystem(myName), cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: user }],
  });

  if (response.stop_reason === "refusal") {
    return { action: "handoff", messages: [], reason: "Claude declined to answer this one" };
  }
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  try {
    const out = JSON.parse(text);
    out.messages = (out.messages || []).map((m) => m.trim()).filter(Boolean).slice(0, 4);
    if (out.action === "reply" && !out.messages.length) out.action = "ignore";
    return out;
  } catch {
    return { action: "handoff", messages: [], reason: "Couldn't read the AI's answer" };
  }
}
