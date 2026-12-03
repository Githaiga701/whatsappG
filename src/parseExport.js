// Parses WhatsApp "Export chat" .txt files (Android and iPhone formats).
//
// Android:  31/12/2023, 21:15 - Gideon: niko njiani
//           12/31/23, 9:15 PM - Gideon: on my way
// iPhone:   [31/12/2023, 21:15:32] Gideon: niko njiani

const INVISIBLE = /[‎‏‪-‮⁦-⁩﻿]/g;

const ANDROID =
  /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp]\.?\s?[Mm]\.?)?\s+-\s+(.*)$/;
const IOS =
  /^\[(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp]\.?\s?[Mm]\.?)?\]\s+(.*)$/;

// Lines that aren't real text messages
const SKIP = [
  /<media omitted>/i,
  /^(image|video|audio|sticker|GIF|document) omitted$/i,
  /\.(jpg|jpeg|png|webp|opus|mp4|pdf|vcf) \(file attached\)$/i,
  /^this message was deleted$/i,
  /^you deleted this message$/i,
  /^null$/,
  /^missed (voice|video) call/i,
  /^waiting for this message/i,
  /^<this message was edited>$/i,
  /^location: https?:\/\//i,
  /^live location shared$/i,
  /^POLL:/,
];

export function cleanText(t) {
  return t
    .replace(INVISIBLE, "")
    .replace(/\s*<This message was edited>\s*$/i, "")
    .trim();
}

export function isSkippable(text) {
  return !text || SKIP.some((re) => re.test(text));
}

/** Returns [{ sender, text, ts }] in file order. System lines are dropped. */
export function parseExport(raw) {
  const lines = raw.replace(/\r\n?/g, "\n").replace(/ | /g, " ").split("\n");
  const rows = [];
  for (let line of lines) {
    line = line.replace(INVISIBLE, "");
    const m = line.match(IOS) || line.match(ANDROID);
    if (m) {
      const [, a, b, y, hh, mm, ss, ampm, rest] = m;
      const idx = rest.indexOf(": ");
      if (idx === -1) {
        rows.push(null); // system line ("X added Y", encryption notice...) - breaks continuation
        continue;
      }
      rows.push({ a: +a, b: +b, y: +y, hh: +hh, mm: +mm, ss: +(ss || 0), ampm, sender: rest.slice(0, idx).trim(), text: rest.slice(idx + 2) });
    } else if (rows.length && rows[rows.length - 1]) {
      rows[rows.length - 1].text += "\n" + line; // multi-line message
    }
  }

  const msgs = rows.filter(Boolean);
  // Work out whether dates are DD/MM or MM/DD for this file
  const dayFirst = msgs.some((r) => r.a > 12) || !msgs.some((r) => r.b > 12);

  return msgs
    .map((r) => {
      const day = dayFirst ? r.a : r.b;
      const month = dayFirst ? r.b : r.a;
      const year = r.y < 100 ? 2000 + r.y : r.y;
      let hour = r.hh;
      if (r.ampm) {
        const pm = /^p/i.test(r.ampm);
        if (pm && hour < 12) hour += 12;
        if (!pm && hour === 12) hour = 0;
      }
      const ts = new Date(year, month - 1, day, hour, r.mm, r.ss).getTime();
      return { sender: r.sender, text: cleanText(r.text), ts };
    })
    .filter((m) => !isSkippable(m.text));
}

/** "WhatsApp Chat with Brian Otieno.txt" -> "Brian Otieno" */
export function chatNameFromFile(filename) {
  return filename
    .replace(/\.(txt|zip)$/i, "")
    .replace(/^WhatsApp Chat (with|-)\s*/i, "")
    .replace(/^_chat$/i, "")
    .trim();
}
