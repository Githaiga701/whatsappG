# Choosing the AI model (including free ones)

The bot can write replies with Claude or with any provider that has an OpenAI-style API. You pick it with three lines in `.env`:

```ini
AI_PROVIDER=openrouter
AI_MODEL=<model name>
AI_API_KEY=<your key>
```

To see which models a provider offers **right now**:

```bash
npm run models            # every model from your AI_PROVIDER
npm run models -- free    # OpenRouter: only the free ones
```

Free models change often (new ones appear, old ones get removed), so always pick from this list rather than copying a name from somewhere else.

After switching, **always test first** with `npm run test-reply`, then restart the bot (`pm2 restart whatsapp-bot`).

---

## Free options

### OpenRouter: many free models in one place (easiest free option)
1. Sign up at https://openrouter.ai and create a key at https://openrouter.ai/keys. No card needed for free models.
2. In `.env`:
   ```ini
   AI_PROVIDER=openrouter
   AI_API_KEY=sk-or-...
   ```
3. Run `npm run models -- free`, pick one (the names end in `:free`), and set `AI_MODEL=` to it. Larger models (70B and up, or the newest DeepSeek / Llama / Qwen / Gemma releases) usually handle Kiswahili and Sheng better than small ones.

Limits: free models allow a limited number of requests per minute and per day. The bot waits and retries automatically when it hits the limit, but on a busy day some replies may be slow or skipped. Adding a few dollars of credit to your OpenRouter account raises the daily free limit a lot.

### Google Gemini: free tier
1. Get a key at https://aistudio.google.com/apikey (sign in with a Google account).
2. In `.env`:
   ```ini
   AI_PROVIDER=gemini
   AI_API_KEY=AIza...
   ```
3. Run `npm run models` and choose a **flash** model (fast, with generous free limits), e.g. `AI_MODEL=gemini-2.5-flash` if it's still listed.

Gemini handles Kiswahili well, which makes it one of the best free choices for this bot.

### Groq: free tier, very fast
1. Get a key at https://console.groq.com/keys.
2. In `.env`:
   ```ini
   AI_PROVIDER=groq
   AI_API_KEY=gsk_...
   ```
3. Run `npm run models` and pick one of the bigger models (look for 70B or larger).

### Ollama: runs on your own machine, completely free, nothing leaves the server
Install it from https://ollama.com, then download a model:
```bash
curl -fsSL https://ollama.com/install.sh | sh
ollama pull <model-name>      # browse names at https://ollama.com/library
```
In `.env`:
```ini
AI_PROVIDER=ollama
AI_MODEL=<model-name>
```
⚠️ This needs a lot of memory. On the free Oracle **ARM** server you can raise it to 4 CPUs / 24 GB and run a mid-size model (about 7–14B), but replies may take 20–60 seconds. It won't run on the 1 GB AMD server. Small models are noticeably worse at sounding like you, especially in Sheng.

---

## Paid options

| Provider | Setup |
|---|---|
| **Claude** (default, best at copying your style) | `AI_PROVIDER=claude`, `ANTHROPIC_API_KEY=...`, `CLAUDE_MODEL=claude-opus-5-5` (or `claude-sonnet-5-5`, or `claude-haiku-5-5` for very cheap) |
| **OpenAI** | `AI_PROVIDER=openai`, `AI_API_KEY=sk-...`, `AI_MODEL=` from `npm run models` |
| **Anything else OpenAI-compatible** (Together, DeepSeek, Mistral, a local LM Studio...) | `AI_PROVIDER=custom`, `AI_BASE_URL=https://.../v1`, `AI_API_KEY=...`, `AI_MODEL=...` |

---

## ⚠️ Privacy with free models

To write each reply, the bot sends the AI the recent conversation and a few snippets from your past chats. Those messages come from your friends and family too.

- **Free tiers often use your data.** Google's free Gemini tier can use prompts to improve its products, and some free models on OpenRouter are run by companies that log or train on requests. Check the provider's terms.
- **Claude, OpenAI and paid tiers** don't train on API data by default.
- **Ollama** keeps everything on your own server.

If privacy matters to you or the people you chat with, use a paid API or Ollama.

## Which should I use?

| You want | Use |
|---|---|
| Replies that sound most like you | Claude (`claude-opus-5-5`) |
| Cheap but still very good | Claude `claude-haiku-5-5` (about $1–3 a month for normal chatting) |
| Totally free | Gemini (flash model) or a big `:free` model on OpenRouter |
| Free and private | Ollama on the Oracle ARM server (slower, lower quality) |
