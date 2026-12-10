import { extractMentions, type ExtractInput } from "./extraction/extract.js";
import type { LlmClient } from "./llm/client.js";
import { hashAuthor, messageId } from "./normalize.js";
import { parseWhatsAppExport } from "./parser/whatsappExport.js";
import type { Store } from "./store/store.js";
import type { Mention, StoredMessage } from "./types.js";

export interface IngestOptions {
  communityId: string;
  defaultCity?: string | null;
  salt: string;
}

export interface IngestSummary {
  communityId: string;
  messagesParsed: number;
  messagesAnalysed: number;
  linesSkipped: number;
  mentionsFound: number;
  brands: number;
  llm: string;
}

/**
 * The ingest pipeline: export text -> parse -> anonymise -> extract -> store.
 *
 * Privacy by design: author names are hashed before storage, and the model
 * sees only "U1", "U2"... aliases, never names or phone numbers.
 */
export async function ingestExport(
  content: string,
  opts: IngestOptions,
  deps: { llm: LlmClient; store: Store },
): Promise<IngestSummary> {
  const { messages: parsed, skipped } = parseWhatsAppExport(content);
  const textMessages = parsed.filter((m) => !m.isMedia && m.text.trim().length > 0);

  const aliases = new Map<string, string>();
  const stored: StoredMessage[] = [];
  const inputs: ExtractInput[] = [];

  for (const m of textMessages) {
    const authorHash = hashAuthor(m.author, opts.salt);
    if (!aliases.has(authorHash)) aliases.set(authorHash, `U${aliases.size + 1}`);
    const id = messageId(opts.communityId, m.timestamp, authorHash, m.text);
    stored.push({ id, communityId: opts.communityId, timestamp: m.timestamp, authorHash, text: m.text });
    inputs.push({ ref: `m${inputs.length}`, authorAlias: aliases.get(authorHash) as string, text: m.text });
  }

  const extracted = await extractMentions(deps.llm, inputs, { defaultCity: opts.defaultCity ?? null });

  const byRef = new Map(inputs.map((input, i) => [input.ref, stored[i] as StoredMessage]));
  const mentions: Mention[] = [];
  for (const e of extracted) {
    const msg = byRef.get(e.ref);
    if (!msg) continue;
    mentions.push({
      id: `${msg.id}:${e.brandId}`,
      messageId: msg.id,
      communityId: msg.communityId,
      authorHash: msg.authorHash,
      timestamp: msg.timestamp,
      brandId: e.brandId,
      brandName: e.brandName,
      category: e.category,
      city: e.city,
      sentiment: e.sentiment,
      reason: e.reason,
    });
  }

  await deps.store.saveMessages(stored);
  await deps.store.saveMentions(mentions);

  return {
    communityId: opts.communityId,
    messagesParsed: parsed.length,
    messagesAnalysed: textMessages.length,
    linesSkipped: skipped,
    mentionsFound: mentions.length,
    brands: new Set(mentions.map((m) => m.brandId)).size,
    llm: deps.llm.name,
  };
}
