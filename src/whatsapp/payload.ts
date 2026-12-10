/**
 * Pull incoming user messages out of a WhatsApp Cloud API webhook payload.
 *
 * Shape (trimmed):
 * {
 *   "object": "whatsapp_business_account",
 *   "entry": [{ "changes": [{ "field": "messages", "value": {
 *       "messages": [{ "id": "wamid...", "from": "316...", "type": "text", "text": { "body": "..." } }],
 *       "statuses": [...]   // delivery receipts for messages WE sent; ignored
 *   }}]}]
 * }
 */
export interface IncomingMessage {
  id: string;
  from: string;
  type: string;
  text: string | null;
}

interface RawMessage {
  id?: unknown;
  from?: unknown;
  type?: unknown;
  text?: { body?: unknown };
}

export function extractIncomingMessages(payload: unknown): IncomingMessage[] {
  const out: IncomingMessage[] = [];
  const p = payload as { object?: string; entry?: { changes?: { field?: string; value?: { messages?: RawMessage[] } }[] }[] };
  if (p?.object !== "whatsapp_business_account" || !Array.isArray(p.entry)) return out;
  for (const entry of p.entry) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") continue;
      for (const m of change.value?.messages ?? []) {
        if (typeof m.id !== "string" || typeof m.from !== "string") continue;
        const type = typeof m.type === "string" ? m.type : "unknown";
        const body = type === "text" && typeof m.text?.body === "string" ? m.text.body : null;
        out.push({ id: m.id, from: m.from, type, text: body });
      }
    }
  }
  return out;
}
