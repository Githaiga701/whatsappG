# Running the bot on Oracle Cloud (Always Free)

> **No physical card?** Oracle rejects virtual cards. See [HOSTING.md](HOSTING.md) for options without one. Steps 3–9 below work on **any** Ubuntu server.

Oracle gives you a small server free for as long as you keep the account. This guide takes about 30–45 minutes. You'll need a computer (Windows, Mac or Linux), your phone, and a bank card for sign-up (Oracle verifies it but doesn't charge you).

---

## 1. Create your Oracle Cloud account

1. Go to **https://www.oracle.com/cloud/free/** and click **Start for free**.
2. Fill in your details. For **Home Region**, pick **South Africa Central (Johannesburg)**. It's the closest to Kenya. ⚠️ You can't change the home region later, and free servers only run there.
3. Add your card. Oracle places a small temporary hold to check the card. Some debit cards get rejected; if that happens, try another Visa or Mastercard.
4. Wait for the "Your account is ready" email (usually a few minutes, sometimes longer), then sign in.

## 2. Create the server

1. In the Oracle console, open the menu (☰) → **Compute** → **Instances** → **Create instance**.
2. **Name:** `whatsapp-bot`.
3. **Image and shape** → click **Edit**:
   - **Image:** click *Change image* → **Canonical Ubuntu** → **24.04** → Select.
   - **Shape:** click *Change shape* → **Ampere** → **VM.Standard.A1.Flex** → set **1 OCPU** and **6 GB memory** → Select.
     (Free covers up to 4 OCPUs and 24 GB in total, and 1 OCPU / 6 GB is plenty for this bot.)
4. **Networking:** leave the defaults. Make sure **Assign a public IPv4 address** is ticked.
5. **Add SSH keys:** choose **Generate a key pair for me** → click **Save private key**. Keep this file safe; it's your only way into the server.
6. Click **Create**. After a minute the status turns green (**Running**). Copy the **Public IP address**.

> **"Out of capacity" error?** Free ARM servers are popular. Either try again in a few hours or another day, or pick a different *Availability domain* if there's more than one. You can also use the always-available small AMD server instead: *Change shape* → **Specialty and previous generation** → **VM.Standard.E2.1.Micro** (1 GB RAM). The setup script adds swap space so it still works, just a bit slower.

The bot only makes outgoing connections, so you don't need to open any ports or change firewall settings.

## 3. Connect to the server

Open a terminal on your computer (**PowerShell** on Windows, **Terminal** on Mac/Linux). Replace the key path and IP with yours:

**Windows (PowerShell):**
```powershell
icacls "C:\Users\YOU\Downloads\ssh-key.key" /inheritance:r /grant:r "$($env:USERNAME):(R)"
ssh -i "C:\Users\YOU\Downloads\ssh-key.key" ubuntu@YOUR_SERVER_IP
```

**Mac / Linux:**
```bash
chmod 600 ~/Downloads/ssh-key.key
ssh -i ~/Downloads/ssh-key.key ubuntu@YOUR_SERVER_IP
```

Type `yes` when it asks about the fingerprint. You're in when the prompt shows `ubuntu@whatsapp-bot:~$`.

## 4. Download the bot and install everything

Your GitHub repository is private, so the server needs a token to download it:

1. On GitHub: **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   Set *Repository access* to **Only select repositories → whatsappG**, *Permissions → Contents* to **Read-only**, then generate it and copy it.
2. On the server:
   ```bash
   git clone https://github.com/Githaiga701/whatsappG.git
   ```
   For **Username**, enter your GitHub username. For **Password**, paste the token (nothing shows while you paste; that's normal).
3. Run the setup script. It installs Node.js, a browser, swap space and pm2, and sets the time zone:
   ```bash
   cd whatsappG
   bash scripts/setup-server.sh
   ```

## 5. Add your settings

```bash
nano .env
```
Fill in:
- **The AI:** either `ANTHROPIC_API_KEY=` (Claude, paid, from https://console.anthropic.com), **or** a free model: `AI_PROVIDER=`, `AI_API_KEY=` and `AI_MODEL=` (see [MODELS.md](MODELS.md), and run `npm run models` to list names)
- `ALLOWLIST=`: the numbers the bot may reply to, e.g. `254712345678,254798765432`
- `PAIR_PHONE=`: **your own** WhatsApp number, e.g. `254700000000`
- `CHROME_PATH` is already filled in by the script. Leave it.

Save with **Ctrl+O**, **Enter**, then exit with **Ctrl+X**.

## 6. Upload your exported chats

Export the chats on your phone (WhatsApp → chat → ⋮ → More → Export chat → Without media) and get the files onto your computer. Then, **from your computer** (not the server), run:

**Windows (PowerShell):**
```powershell
scp -i "C:\Users\YOU\Downloads\ssh-key.key" "C:\Users\YOU\Downloads\WhatsApp Chat*" ubuntu@YOUR_SERVER_IP:~/whatsappG/chats/
```
**Mac / Linux:**
```bash
scp -i ~/Downloads/ssh-key.key ~/Downloads/WhatsApp\ Chat* ubuntu@YOUR_SERVER_IP:~/whatsappG/chats/
```

(If you prefer drag-and-drop on Windows, use **WinSCP** with the same IP, username `ubuntu`, and the key file.)

## 7. Build the bot's memory and test it

Back on the server:
```bash
npm run import          # learns from your chats
npm run profile         # writes data/style.md (how you text)
nano data/style.md      # fill in the "About me" part
npm run test-reply      # chat with it here - Ctrl+C to quit
```

## 8. Link your WhatsApp

```bash
npm start
```
After about 30 seconds you'll see **Pairing code: ABCD-EFGH**. On your phone:
**WhatsApp → Settings → Linked devices → Link a device → Link with phone number instead** → type the code.

When the server shows **Bot is live**, you'll also get a message in your "Message yourself" chat. Press **Ctrl+C** to stop it for now.

## 9. Keep it running 24/7

```bash
pm2 start src/bot.js --name whatsapp-bot
pm2 save
sudo env PATH=$PATH pm2 startup systemd -u ubuntu --hp /home/ubuntu
```
You can now close the terminal. The bot keeps running and restarts on its own after crashes or server reboots.

---

## Everyday commands (on the server)

| What | Command |
|---|---|
| See what it's doing | `pm2 logs whatsapp-bot` (Ctrl+C to stop watching) |
| Restart it | `pm2 restart whatsapp-bot` |
| Stop it | `pm2 stop whatsapp-bot` |
| Change settings | `nano .env` then `pm2 restart whatsapp-bot` |
| Get the latest code | `git pull && npm install --omit=dev && pm2 restart whatsapp-bot` |
| Re-learn after adding chats | `npm run import && pm2 restart whatsapp-bot` |

You can also pause or resume it from your phone at any time with `/pause` and `/resume` in "Message yourself".

## Troubleshooting

- **Logged out / asks for a code again:** WhatsApp unlinked the device (this happens if your phone is offline for about 14 days, or you removed it under Linked devices). Run `pm2 stop whatsapp-bot`, then `npm start` and pair again, then `pm2 start whatsapp-bot`.
- **"Failed to launch the browser":** run `bash scripts/setup-server.sh` again and check that `CHROME_PATH` in `.env` points to a file that exists.
- **Server feels slow or the bot crashes on the 1 GB server:** check `free -m`. Swap should show 2 GB. The ARM server (6 GB) avoids this.
- **Oracle stopped the server:** Oracle can reclaim *idle* Always Free servers (very low CPU, network and memory use for 7 days). This bot is light, so it can happen. To prevent it, upgrade the account to **Pay As You Go** under *Billing*. You still pay nothing as long as you stay within the Always Free limits, which this setup does.
