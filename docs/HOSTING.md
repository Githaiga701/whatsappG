# Hosting without a credit card

The bot has to stay running to reply, because it keeps a live connection to WhatsApp. Two options work from Kenya without a credit card or a virtual card:

| | Cost | Best for |
|---|---|---|
| **A. Your own laptop or PC** | Free | Getting started. It replies while the computer is on and online. |
| **B. A small server paid with M-Pesa** | About KES 600–1,000 a month | Replying 24/7 even when your computer is off |

Free cloud servers (Oracle, Google Cloud, AWS, Fly.io and so on) all ask for a card. Free "app hosting" sites (Render, Railway, Hugging Face...) either sleep after a few minutes, wipe the WhatsApp login on every restart, or don't have enough memory for the browser the bot runs.

---

## A. Run it on your own laptop or PC (free)

### Windows
1. Install **Node.js LTS** from https://nodejs.org (click Next through the installer).
2. Install **Git** from https://git-scm.com/download/win (defaults are fine).
3. Open **PowerShell** and run:
   ```powershell
   git clone https://github.com/Githaiga701/whatsappG.git
   cd whatsappG
   npm install
   copy .env.example .env
   notepad .env
   ```
   Fill in your AI key and `ALLOWLIST`, then save. Leave `CHROME_PATH` empty; `npm install` downloads Chrome for you.
4. Put your exported chats in the `chats` folder (and other app downloads in `profiles`), then:
   ```powershell
   npm run import
   npm run profile
   npm run test-reply
   npm start
   ```
   Scan the QR code (or set `PAIR_PHONE` to get a code). When it says **Bot is live**, press **Ctrl+C**.
5. Keep it running in the background, and start it automatically when Windows starts:
   ```powershell
   npm install -g pm2 pm2-windows-startup
   pm2-startup install
   pm2 start src/bot.js --name whatsapp-bot
   pm2 save
   ```
6. Stop the laptop from sleeping. Go to **Settings → System → Power → Screen and sleep**, and under *When plugged in, put my device to sleep after* choose **Never**. If you close the lid, also set **Control Panel → Power Options → Choose what closing the lid does → Do nothing** (when plugged in).

### Mac
1. Install **Node.js LTS** from https://nodejs.org.
2. In **Terminal**:
   ```bash
   git clone https://github.com/Githaiga701/whatsappG.git
   cd whatsappG && npm install && cp .env.example .env && open -e .env
   ```
3. Same as Windows steps 4–5, but for step 5 run `pm2 startup` and paste the command it prints.
4. **System Settings → Battery (or Energy) → Options**: turn on *Prevent automatic sleeping when the display is off* (on power adapter).

### Linux
Run `bash scripts/setup-server.sh` in the project folder, then follow the steps it prints.

### Good to know
- If the computer goes off or loses internet, messages wait. When it comes back the bot reconnects, but it **won't** reply to messages older than 5 minutes, so nobody gets a sudden late reply.
- An old laptop you no longer use, left plugged in at home, works well as a free always-on server.
- Your phone stays the main device. It just needs internet at least once every couple of weeks, or WhatsApp unlinks the bot.

---

## B. A small server paid with M-Pesa (24/7)

Any Ubuntu server with **at least 1 GB RAM** (2 GB is more comfortable) works. Two ways to pay without a card:

**1. Kenyan hosts that take M-Pesa directly.** Several Kenyan hosting companies sell "VPS" or "cloud server" plans you can pay for with M-Pesa (for example Truehost, HostPinnacle or Kenya Web Experts). Compare their current VPS prices, then pick **Ubuntu 22.04 or 24.04** and the smallest plan with 1–2 GB RAM.

**2. International providers through PayPal.** You can top up PayPal from M-Pesa (link them in the M-Pesa app under *M-PESA Global → PayPal*, or by dialling \*334#). These providers accept PayPal:
- **DigitalOcean**: a 1 GB "Droplet" costs about $6 a month. PayPal works after a small prepayment.
- **Vultr**: 1 GB from about $5–6 a month. Accepts PayPal.
- **Contabo**: much more RAM for about the same price. Accepts PayPal.
- **Hetzner**: cheapest in Europe, about €4 a month, but new accounts sometimes have to verify an ID.

Pick the region closest to you (Europe or South Africa is fine; it only affects speed a little).

### Setting it up
When you create the server, choose **Ubuntu** and either set a password or add an SSH key. Then follow **[ORACLE-CLOUD.md](ORACLE-CLOUD.md) from step 3 ("Connect to the server")**. Everything from there works on any Ubuntu server. Two differences:
- The username may be **`root`** instead of `ubuntu` (your provider's email or dashboard tells you). Use it wherever the guide says `ubuntu`.
- At the end, for "Start on reboot", run the exact `pm2 startup` command that `scripts/setup-server.sh` prints, since it's already filled in for your username.

---

## Other things people try (and why they don't work well)

| Option | Problem |
|---|---|
| Cloudflare Workers | Only runs for seconds per request; can't hold a WhatsApp connection |
| Render / Railway / Koyeb free | Sleep when idle, need a card, or delete the WhatsApp login on restart |
| Replit / Glitch / Hugging Face Spaces | Not always on, and the login is lost when they restart |
| An old Android phone (Termux) | Possible, but this bot runs a full Chrome browser, which is hard to set up and heavy on a phone. Ask if you want a phone-friendly version that doesn't need Chrome. |
