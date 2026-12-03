// Phone-number helpers. WhatsApp increasingly hides people's numbers behind private IDs
// ("1234567890@lid"), so we ask WhatsApp for the real number before checking the allowlist.

import { normalizeNumber } from "./config.js";

export { normalizeNumber };

/**
 * Works out who sent a message.
 * @returns {Promise<{ phone: string, lid: string, name: string, isMyContact: boolean }>}
 *   phone = real number (e.g. 254712345678) or "" if WhatsApp won't reveal it
 *   lid   = private ID number if the chat uses one
 */
export async function resolveSender(client, msg) {
  const from = msg.author || msg.from; // author is set in groups
  const [user, server] = from.split("@");
  let phone = server === "c.us" ? user : "";
  const lid = server === "lid" ? user : "";

  let contact = null;
  try {
    contact = await msg.getContact();
  } catch {}

  if (!phone && contact?.id?.server === "c.us") phone = contact.id.user;
  if (!phone && lid && typeof client.getContactLidAndPhone === "function") {
    try {
      const [res] = await client.getContactLidAndPhone([from]);
      if (res?.pn) phone = String(res.pn).split("@")[0];
    } catch {}
  }
  if (!phone && contact?.number && contact.number !== lid) phone = contact.number;

  phone = normalizeNumber(phone);
  return {
    phone,
    lid,
    name: contact?.name || contact?.pushname || msg._data?.notifyName || phone || lid || "Unknown",
    isMyContact: !!contact?.isMyContact,
  };
}

/** True if any of the sender's identifiers is in the list (numbers or private IDs). */
export function senderIn(list, sender) {
  return list.some((n) => n && (n === sender.phone || n === sender.lid));
}
