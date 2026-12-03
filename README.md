# WhatsApp twin bot

Replies to your WhatsApp messages from your own number in your own style (English, Kiswahili and Sheng), using your exported chat history and an AI model: Claude, or a **free** model from OpenRouter, Google Gemini, Groq or Ollama.

> ⚠️ **Risk:** this logs in to your personal number as a "linked device", the same way WhatsApp Web does. That isn't officially allowed, so WhatsApp *can* ban the number. Keep the risk low: start with a small allowlist, don't message strangers or send bulk messages, and keep the reply limits.

## How it works

```
Friend messages you ─▶ bot waits ~12s (they often send several messages)
                     ─▶ is the bot allowed to reply? (allowlist, not paused, you haven't replied yourself)
                     ─▶ finds similar past chats where YOU replied + loads your style guide
                     ─▶ the AI writes a reply in your voice   (or hands off to you if it's money / serious / unsure)
                     ─▶ shows "typing…", waits a human-like delay, sends
                     ─▶ sends you a note in your "Message yourself" chat
```

## 1. Install (once)

You need **Node.js 18+** ([nodejs.org](https://nodejs.org)).

```bash
cd whatsapp-bot
npm install
cp .env.example .env
```

Open `.env` and fill in `ALLOWLIST` and the AI you want to use:

- **Claude (best quality, paid):** set `ANTHROPIC_API_KEY` (from [console.anthropic.com](https://console.anthropic.com)). This is the default.
- **Free:** set `AI_PROVIDER` (`openrouter`, `gemini`, `groq` or `ollama`), `AI_API_KEY` and `AI_MODEL`. Run `npm run models` to see the model names. See **[docs/MODELS.md](docs/MODELS.md)** for step-by-step setup and the privacy trade-offs of free models.

## 2. Export your chats

On your phone, for each chat you want the bot to learn from (the more the better, and include the people it will reply to):

**WhatsApp → open the chat → ⋮ (or the contact name on iPhone) → More → Export chat → Without media**

**Group chats help too.** Export your active groups. The bot learns how you joke, react and keep a conversation going from **your own** messages there, and from what you were replying to. It still only *replies* in one-on-one chats, never in groups. Other people's messages are only used as context; the bot never copies their way of texting.

Save or send each file to your computer and put it in the `chats/` folder. Both `.txt` and `.zip` work. Don't rename them: the name ("WhatsApp Chat with Brian") tells the bot who the chat is with.

### Optional: your other accounts
The bot can also learn from **Instagram, Facebook/Messenger, Telegram and X**: your DMs give it more reply examples, and your bios, posts and profile info teach it who you are. Download your data from each app and drop the files into `profiles/`. Step by step: **[docs/OTHER-ACCOUNTS.md](docs/OTHER-ACCOUNTS.md)**.

## 3. Build your "brain"

```bash
npm run import     # reads chats/ (and profiles/), finds your messages, builds the example library
npm run profile    # the AI studies how you text and writes data/style.md
```

Open **`data/style.md`** and fill in the "About me" section. Anything you write there, the bot knows (nicknames, where you work, what to say if someone wants to meet up, topics to avoid).

## 4. Test it in the terminal first

Check that everything is set up (settings, your data, the browser, and one real AI reply):
```bash
npm run doctor
```


```bash
npm run test-reply              # chat with your bot as a stranger
npm run test-reply -- "Brian"   # pretend to be Brian (uses your history with Brian)
```

If it doesn't sound like you, edit `data/style.md` and try again, or try a different model (`AI_PROVIDER` / `AI_MODEL`; see [docs/MODELS.md](docs/MODELS.md)). With Claude you can also set `CLAUDE_EFFORT=medium` for more careful replies.

## 5. Go live

```bash
npm start
```

A QR code appears. On your phone: **WhatsApp → Settings → Linked devices → Link a device**, then scan it. You only need to do this once; the login is saved in `wa-session/`.

If you're on a server or scanning is awkward, set `PAIR_PHONE=2547XXXXXXXX` (your own number) in `.env`. The bot then prints an 8-character code instead: on your phone go to **Linked devices → Link a device → Link with phone number instead** and type it.

## Controlling it from your phone

Open your **"Message yourself"** chat in WhatsApp and send:

| Command | What it does |
|---|---|
| `/pause` / `/resume` | Turn auto-reply off / on |
| `/status` | Show mode, AI, allowlist, blocklist **and the last messages it skipped, with the reason** |
| `/allow 0712345678` | Let the bot reply to this number (also takes a private ID; see below) |
| `/remove 0712345678` | Take a number off the allowlist |
| `/block 0712345678` | Never reply to this number |
| `/mode contacts` | Reply to anyone saved in your contacts (blocklist still applies) |
| `/mode allowlist` | Only reply to the allowlist |

**Didn't reply to someone?** Send `/status`, or look at the terminal / `pm2 logs whatsapp-bot`. Every incoming message is logged with the reason it was skipped. If WhatsApp hides someone's number (it shows a "private ID" instead), the log tells you the exact `/allow …` command to send.

It also sends you a note in that chat:
- 🤖 every time it replies (turn off with `NOTIFY_SELF_ON_REPLY=false`)
- ⚠️ when it decided **not** to reply and you should (money, serious news, someone asking "is this a bot?", or anything it isn't sure about)
- 📎 when someone sent a voice note or photo it can't see

**If you reply yourself in a chat**, the bot stays out of that chat for 45 minutes (`TAKEOVER_MINUTES`).

## How it replies
- **Reads the room:** it works out the mood and who the person is to you, then matches it. It jokes back at banter, keeps it short with someone giving dry replies, stays respectful with family, and **flirts back when someone flirts with you** (playful, matching their level, never explicit).
- **Usually one message:** it only sends a second message when that's natural, not every time.
- **Emojis when they add something:** any emoji that fits, not just the ones you've used before, and not in every message.
- Each 🤖 note in "Message yourself" includes the vibe it read, so you can see why it replied the way it did.

## What it will never do
- Reply in groups, statuses or channels
- Make promises for you, set up actual dates or meetups, or send or lend money
- Handle serious relationship talk ("what are we", breakups) or explicit messages. It alerts you instead.
- Make up facts about you (where you are, your plans)
- Deny being a bot. If someone asks, it stays quiet and alerts you.

## Hosting (keeping it on 24/7)

The bot has to run **all the time**: it keeps a live connection to WhatsApp and runs a headless Chrome in the background.

👉 **No credit card? Start here: [docs/HOSTING.md](docs/HOSTING.md)**. It covers running it on your own laptop (free) or on a small server paid with M-Pesa or PayPal.

| Option | Cost | Notes |
|---|---|---|
| **Your own laptop or PC** | Free | Easiest. Replies while the computer is on and online. |
| **Small server paid with M-Pesa / PayPal** | ~KES 600–1,000 a month | 24/7. Kenyan hosts take M-Pesa; DigitalOcean, Vultr and Contabo take PayPal. |
| Oracle Cloud "Always Free" | Free | Needs a physical card (virtual cards are rejected). Guide: [docs/ORACLE-CLOUD.md](docs/ORACLE-CLOUD.md) |

**Cloudflare free tier won't work.** Cloudflare Workers only run for a few seconds at a time when a web request comes in. They can't keep a WhatsApp session open or run Chrome.

On any Ubuntu server, `scripts/setup-server.sh` installs everything for you.

### Running on a Linux server (manual)

```bash
# on a fresh Ubuntu server
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
# libraries Chrome needs
sudo apt-get install -y libnss3 libatk1.0-0t64 libatk-bridge2.0-0t64 libcups2t64 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxrandr2 libgbm1 libpango-1.0-0 libasound2t64
# copy the whatsapp-bot folder up (with your chats/ and data/), then:
cd whatsapp-bot && npm install
npm start          # scan the QR once, then Ctrl+C
sudo npm install -g pm2
pm2 start src/bot.js --name whatsapp-bot
pm2 save && pm2 startup   # restarts automatically after reboots/crashes
pm2 logs whatsapp-bot     # watch what it's doing
```

On older Ubuntu releases (22.04), the library names don't end in `t64` (for example `libasound2`).

## Files

| Path | What it is |
|---|---|
| `chats/` | Your exported WhatsApp chats (private, keep it off GitHub) |
| `profiles/` | Data downloads from Instagram, Facebook, Telegram, X (private) |
| `data/about-sources.json` | Your bios, posts and profile details pulled from `profiles/` |
| `data/history.json` | Your past replies, used as examples |
| `data/style.md` | How you text. **Edit this.** |
| `data/replies.log.jsonl` | Everything the bot decided and sent |
| `data/state.json` | Allowlist, blocklist and paused state set by commands |
| `src/bot.js` | WhatsApp connection and safety rules |
| `src/brain.js` | The instructions given to the AI |
| `src/ai.js` | Picks the AI provider from `.env` |
| `src/claude.js` | Claude API calls (works with any Claude model) |
| `src/openaiCompat.js` | OpenRouter / Gemini / Groq / Ollama / OpenAI calls |
| `src/otherSources.js` | Reads the Instagram / Facebook / Telegram / X exports |
| `scripts/models.js` | `npm run models`: lists the models your provider offers |

## Privacy
Your exported chats include other people's messages. They stay on your machine or server, and only the few relevant snippets are sent to the AI provider for each reply. Free providers may keep or train on that data; see [docs/MODELS.md](docs/MODELS.md#️-privacy-with-free-models). Don't commit `chats/`, `profiles/`, `data/`, `.env` or `wa-session/` anywhere (they're already in `.gitignore`).
