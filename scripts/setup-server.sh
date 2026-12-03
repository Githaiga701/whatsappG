#!/usr/bin/env bash
# One-time setup for an Ubuntu server (made for Oracle Cloud Always Free, works on any Ubuntu 22.04/24.04).
# Run it from inside the project folder:
#     bash scripts/setup-server.sh
# Safe to run again.

set -euo pipefail

cd "$(dirname "$0")/.."
APP_DIR="$(pwd)"
ARCH="$(uname -m)"
say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }

say "Server: $(. /etc/os-release && echo "$PRETTY_NAME"), CPU: $ARCH, RAM: $(free -m | awk '/Mem:/{print $2}') MB"

# 1. Swap space: small servers (1 GB RAM) need it to run Chrome
if [ "$(swapon --show | wc -l)" -eq 0 ] && [ "$(free -m | awk '/Mem:/{print $2}')" -lt 4000 ]; then
  say "Adding 2 GB of swap"
  sudo fallocate -l 2G /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=2048
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

# 2. Time zone (so the bot knows what time it is for you)
say "Setting time zone to Africa/Nairobi"
sudo timedatectl set-timezone Africa/Nairobi || true

# 3. Node.js 22
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  say "Installing Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "Node $(node -v)"

# 4. A browser for WhatsApp Web
if [ "$ARCH" = "x86_64" ]; then
  CHROME=/usr/bin/google-chrome-stable
  if [ ! -x "$CHROME" ]; then
    say "Installing Google Chrome"
    curl -fsSL -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
    sudo apt-get update
    sudo apt-get install -y /tmp/chrome.deb   # pulls in every library Chrome needs
    rm -f /tmp/chrome.deb
  fi
else
  # Google doesn't make Chrome for ARM Linux - use Chromium from snap (Oracle "Ampere A1" servers)
  CHROME=/snap/bin/chromium
  if [ ! -x "$CHROME" ]; then
    say "Installing Chromium"
    command -v snap >/dev/null || sudo apt-get install -y snapd
    sudo snap install chromium
  fi
fi
echo "Browser: $CHROME"

# 5. Project dependencies (skip Puppeteer's own Chrome download, we use the one above)
say "Installing the bot's packages"
PUPPETEER_SKIP_DOWNLOAD=true npm install --omit=dev --no-audit --no-fund

# 6. pm2 keeps the bot running and restarts it after crashes/reboots
if ! command -v pm2 >/dev/null; then
  say "Installing pm2"
  sudo npm install -g pm2
fi

# 7. .env file
if [ ! -f .env ]; then
  cp .env.example .env
  say "Created .env from the template"
fi
if grep -q '^CHROME_PATH=' .env; then
  sed -i "s#^CHROME_PATH=.*#CHROME_PATH=$CHROME#" .env
else
  echo "CHROME_PATH=$CHROME" >> .env
fi
mkdir -p chats profiles data

say "Done!"
cat <<EOF

Next steps:
  1. Edit your settings:          nano $APP_DIR/.env
       (ANTHROPIC_API_KEY, ALLOWLIST, and PAIR_PHONE = your own number)
  2. Upload your exported chats into $APP_DIR/chats/
  3. Build the bot's memory:       npm run import && npm run profile
  4. Try it:                       npm run test-reply
  5. Link WhatsApp (first time):   npm start
       then type the pairing code on your phone, wait for "Bot is live", press Ctrl+C
  6. Run it 24/7:                  pm2 start src/bot.js --name whatsapp-bot && pm2 save
  7. Start on reboot:              sudo env PATH=\$PATH pm2 startup systemd -u $USER --hp $HOME

EOF
