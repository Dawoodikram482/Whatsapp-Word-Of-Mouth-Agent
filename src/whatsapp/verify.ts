import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * GET /webhook handshake. When you save the webhook URL in the Meta dashboard,
 * Meta calls it with hub.mode=subscribe, hub.verify_token=<your token> and a
 * random hub.challenge. We must echo the challenge if the token matches.
 */
export function verifyHandshake(
  query: Record<string, unknown>,
  expectedToken: string,
): { ok: true; challenge: string } | { ok: false } {
  const mode = query["hub.mode"];
  const token = query["hub.verify_token"];
  const challenge = query["hub.challenge"];
  if (mode === "subscribe" && typeof token === "string" && safeEqual(token, expectedToken) && typeof challenge === "string") {
    return { ok: true, challenge };
  }
  return { ok: false };
}

/**
 * POST /webhook signature check. Meta signs every payload with your app secret:
 *   X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the raw body>
 * Without this check anyone who finds the URL could make the bot send messages.
 * It must run on the raw bytes, before JSON parsing changes them.
 */
export function verifySignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  return safeEqual(header.slice("sha256=".length), expected);
}

/** Constant-time comparison, so response timing doesn't leak how much of a secret matched. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
