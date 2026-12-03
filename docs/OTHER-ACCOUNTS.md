# Learning from your other accounts

The bot can learn from **Instagram, Facebook/Messenger, Telegram and X (Twitter)** as well as WhatsApp:

- **Your DMs** become more examples of how you reply to people. Flirty Instagram DMs are especially useful for the "flirt back" behaviour.
- **Your bios, posts, captions, comments, tweets and profile details** teach it who you are: where you live, your school or work, your team, your interests, what you joke about. It uses this so replies sound like they come from you specifically.

These apps don't let bots read your account live, so you download your own data once (each app has a button for this) and drop the file into the `profiles/` folder. Repeat every few months to keep it up to date.

---

## 1. Download your data

Choose **JSON** wherever there's a format option, and skip photos and videos. The bot only reads text, and media makes the download huge.

### Instagram
1. Profile → ☰ menu → **Accounts Center** → **Your information and permissions** → **Download your information**.
2. **Download or transfer information** → pick your Instagram account → **Some of your information**.
3. Tick **Messages**, **Posts**, **Comments** and **Personal information** → Next.
4. **Download to device** → Date range **All time**, Format **JSON**, Media quality **Low** → **Create files**.
5. Instagram emails you when it's ready (anywhere from minutes to a few days). Download the `.zip`.

### Facebook / Messenger
Same steps as Instagram in **Accounts Center**, but pick your **Facebook** account and tick **Messages**, **Posts** and **Profile information**. Format **JSON**.

> **Messenger chats missing from the download?** Chats that use end-to-end encryption are stored separately. In Messenger: **Settings → Privacy & safety → End-to-end encrypted chats → Message storage → Download secure storage data**. Put that file in `profiles/` too. (Menu names vary slightly between app versions.)

### Telegram
Use **Telegram Desktop** (the computer app; the phone app can't export):
1. **Settings → Advanced → Export Telegram data**.
2. Tick **Account information**, **Personal chats** and (optionally) **Private groups**. Untick photos, videos, voice messages and stickers.
3. Format: **Machine-readable JSON** → **Export**.
4. You get a folder with `result.json` in it. Copy the whole folder.

### X (Twitter)
1. **Settings and privacy → Your account → Download an archive of your data**.
2. Confirm your password or code → **Request archive**. It takes a day or more.
3. Download the `.zip` when X notifies you.

---

## 2. Put the files in `profiles/`

Drop the **.zip files or folders as they are**. No need to unzip or rename them:

```
whatsappG/
  chats/       ← WhatsApp exports (as before)
  profiles/    ← everything else
    instagram-yourname-2025-11-01.zip
    facebook-yourname-2025-11-01.zip
    Telegram Desktop/DataExport_2025-11-01/   (the folder with result.json)
    twitter-2025-11-01-xxxx.zip
```

Keep "instagram" in the Instagram file name (the default name already has it). That's how the bot tells Instagram DMs apart from Facebook ones.

On the server, upload them from your computer the same way as the WhatsApp chats:
```bash
scp -i ~/Downloads/ssh-key.key ~/Downloads/instagram-*.zip ubuntu@YOUR_SERVER_IP:~/whatsappG/profiles/
```

## 3. Tell it your names (optional)

The bot usually works out which messages are yours by itself, using the name on your own profile in each export. If the import says it *guessed* or *skipped* chats, add your display names and usernames from those apps to `.env`:

```ini
MY_NAMES=Gideon K,gideon_ke,Gideon Kamau
```

## 4. Rebuild

```bash
npm run import     # now also reads profiles/
npm run profile    # rewrites data/style.md, including "About me (from my social media)"
```

The import shows what it found, e.g.:
```
  Instagram DM threads: 214
  Telegram chats: 37
  X posts: 1240
Reply examples learned: 5321  (812 from group chats)
  by app:               whatsapp 3100, instagram 1650, telegram 420, x 151
About you:              3 bios, 7 profile facts, 500 posts/comments
```

Then **open `data/style.md` and check the "About me (from my social media)" section**. Delete anything wrong, outdated or that you don't want the bot to know. Your own "About me (fill this in)" section is never overwritten.

Restart the bot: `pm2 restart whatsapp-bot`.

---

## Privacy

- The exports stay in `profiles/` on your machine or server and are **never** committed to GitHub (`profiles/` is in `.gitignore`).
- The bot only reads chats, posts, comments, bios and basic profile details. It ignores everything else in the export (logins, ads data, contacts, location history...), but that data is still inside the files, so keep them safe and delete what you don't need.
- As with WhatsApp chats, your DMs include other people's messages, and snippets can be sent to the AI as examples. With a free AI provider, see the privacy note in [MODELS.md](MODELS.md).
