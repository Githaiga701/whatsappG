// Finds a browser for WhatsApp Web. Order:
//   1. CHROME_PATH from .env
//   2. the Chrome that `npm install` downloads (if it actually downloaded)
//   3. Google Chrome installed on this computer
//   4. Microsoft Edge (every Windows PC has it; it's Chromium too)
//   5. Chromium
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { config } from "./config.js";

function bundledChrome() {
  try {
    const require = createRequire(import.meta.url);
    const fromWweb = createRequire(require.resolve("whatsapp-web.js"));
    const p = fromWweb("puppeteer").executablePath();
    return p && fs.existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

function installedBrowsers() {
  const env = process.env;
  if (process.platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean);
    return [
      ...roots.map((r) => path.join(r, "Google", "Chrome", "Application", "chrome.exe")),
      ...roots.map((r) => path.join(r, "Microsoft", "Edge", "Application", "msedge.exe")),
      ...roots.map((r) => path.join(r, "Chromium", "Application", "chrome.exe")),
    ];
  }
  if (process.platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ];
  }
  return ["/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/usr/bin/microsoft-edge", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];
}

/** Returns a browser path, or "" to let puppeteer try its default. */
export function findBrowser() {
  if (config.chromePath) {
    if (!fs.existsSync(config.chromePath)) console.warn(`! CHROME_PATH "${config.chromePath}" doesn't exist - looking for another browser.`);
    else return config.chromePath;
  }
  const found = bundledChrome() || installedBrowsers().find((p) => fs.existsSync(p));
  if (!found) {
    console.error(
      "No browser found. Either install Google Chrome, run `npx puppeteer browsers install chrome`, or set CHROME_PATH in .env."
    );
    return "";
  }
  return found;
}
