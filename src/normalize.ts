import { createHash, createHmac } from "node:crypto";

/**
 * Turn a brand name into a stable ID so spelling variants group together.
 *
 *   "Lot Sixty One"   -> "lot-sixty-one"
 *   "Café de Klok!"   -> "cafe-de-klok"
 *   "Bean Theory B.V."-> "bean-theory"
 *
 * The LLM is asked to return a canonical name first ("Lot 61" and "lot61" both
 * become "Lot Sixty One" if the chat makes clear they're the same place). This
 * function only does the mechanical part: accents, case, punctuation, and
 * common legal suffixes. Fuzzy matching is a listed next step.
 */
export function brandIdFromName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(b\.?v\.?|ltd|inc|gmbh|llc)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function normalizeCity(city: string | null | undefined): string | null {
  if (!city) return null;
  const c = city.normalize("NFKD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  return c.length > 0 ? c : null;
}

/** Salted SHA-256 of an author's name. Lets us count unique people without storing who they are. */
export function hashAuthor(author: string, salt: string): string {
  return createHash("sha256").update(`${salt}:${author.trim().toLowerCase()}`).digest("hex").slice(0, 16);
}

/**
 * Keyed hash for identifiers that contain a phone number. WhatsApp message IDs
 * ("wamid...") carry the sender's number in base64, so they are never logged or stored raw.
 */
export function hashIdentifier(value: string, salt: string): string {
  return createHmac("sha256", salt).update(value).digest("hex").slice(0, 32);
}

/** Deterministic message ID: the same line in a re-uploaded export gets the same ID. */
export function messageId(communityId: string, timestamp: string, authorHash: string, text: string): string {
  return createHash("sha256").update(`${communityId}|${timestamp}|${authorHash}|${text}`).digest("hex").slice(0, 20);
}
