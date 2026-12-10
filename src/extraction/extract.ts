import { z } from "zod";
import type { LlmClient } from "../llm/client.js";
import { brandIdFromName, normalizeCity } from "../normalize.js";
import { CATEGORIES, type Category, SENTIMENTS, type Sentiment } from "../types.js";

/** What we ask the model to return for one batch of messages. */
export const extractionSchema = z.object({
  mentions: z.array(
    z.object({
      messageId: z.string().describe("The id in square brackets of the message containing the mention, e.g. m12"),
      brandName: z.string().describe("Canonical name of the brand, business or place, properly capitalised"),
      category: z.enum(CATEGORIES),
      city: z.string().nullable().describe("City the place is in, or null if unknown"),
      sentiment: z.enum(SENTIMENTS),
      reason: z.string().describe("Why, in at most 12 words"),
    }),
  ),
});
export type ExtractionResult = z.infer<typeof extractionSchema>;

export const EXTRACTION_SYSTEM = `You analyse messages from a WhatsApp community to find word-of-mouth about brands, businesses and places.

For each message, find every specific, named brand, business or place that the message talks about, and classify the author's stance:
- "recommendation": the author praises it or advises others to go/buy/use it.
- "complaint": the author criticises it or advises against it.
- "neutral": it's mentioned without an opinion (a question, a logistics remark, a mention in passing).

Rules:
- Only named entities. "a nice bakery near the station" is not a mention.
- Replies count. If a message like "yes! their croissants are amazing" clearly refers to a place named in an earlier message, attribute a mention of that place to the reply.
- Use one canonical brandName per place even if people spell it differently.
- category must be one of: ${CATEGORIES.join(", ")}.
- city: the city where the place is, if the conversation makes it clear; otherwise use the community's default city if one is given; otherwise null.
- Messages marked CONTEXT are earlier messages shown for reference only. Never return mentions for them.
- Return an empty list if there are no mentions. Do not invent places.`;

export interface ExtractInput {
  /** Short in-batch id ("m0", "m1"...). Real IDs and names never go to the model. */
  ref: string;
  /** Anonymous alias such as "U3", consistent within one ingest. */
  authorAlias: string;
  text: string;
}

export interface ExtractedMention {
  ref: string;
  brandId: string;
  brandName: string;
  category: Category;
  city: string | null;
  sentiment: Sentiment;
  reason: string;
}

export interface ExtractOptions {
  batchSize?: number;
  contextSize?: number;
  concurrency?: number;
  defaultCity?: string | null;
}

export function buildExtractionPrompt(batch: ExtractInput[], context: ExtractInput[], defaultCity: string | null): string {
  const lines: string[] = [];
  lines.push(`Community default city: ${defaultCity ?? "none"}`);
  if (context.length > 0) {
    lines.push("", "CONTEXT (do not extract from these):");
    for (const m of context) lines.push(`(${m.authorAlias}) ${m.text}`);
  }
  lines.push("", "MESSAGES:");
  for (const m of batch) lines.push(`[${m.ref}] (${m.authorAlias}) ${m.text}`);
  return lines.join("\n");
}

/** Run promises with a small concurrency cap so we don't hit Vertex AI quota limits. */
async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T);
    }
  });
  await Promise.all(workers);
  return results;
}

const SENTIMENT_RANK: Record<Sentiment, number> = { neutral: 0, complaint: 1, recommendation: 1 };

/**
 * Extract mentions from messages, in batches.
 *
 * Batching (default 30 messages per call) is ~30x fewer calls than one call
 * per message, and gives the model the surrounding conversation, which it
 * needs for replies like "+1, love that place".
 */
export async function extractMentions(
  llm: LlmClient,
  messages: ExtractInput[],
  opts: ExtractOptions = {},
): Promise<ExtractedMention[]> {
  const batchSize = opts.batchSize ?? 30;
  const contextSize = opts.contextSize ?? 5;
  const defaultCity = normalizeCity(opts.defaultCity ?? null);

  const batches: { batch: ExtractInput[]; context: ExtractInput[] }[] = [];
  for (let start = 0; start < messages.length; start += batchSize) {
    batches.push({
      batch: messages.slice(start, start + batchSize),
      context: messages.slice(Math.max(0, start - contextSize), start),
    });
  }

  const perBatch = await mapLimited(batches, opts.concurrency ?? 3, async ({ batch, context }) => {
    const validRefs = new Set(batch.map((m) => m.ref));
    const result = await llm.generateJson({
      task: "extract",
      system: EXTRACTION_SYSTEM,
      prompt: buildExtractionPrompt(batch, context, defaultCity),
      input: { batch, context, defaultCity },
      schema: extractionSchema,
    });

    // Keep only mentions that point at a message in this batch and have a usable name.
    const byKey = new Map<string, ExtractedMention>();
    for (const m of result.mentions) {
      if (!validRefs.has(m.messageId)) continue;
      const brandId = brandIdFromName(m.brandName);
      if (!brandId) continue;
      const mention: ExtractedMention = {
        ref: m.messageId,
        brandId,
        brandName: m.brandName.trim(),
        category: m.category,
        city: normalizeCity(m.city) ?? defaultCity,
        sentiment: m.sentiment,
        reason: m.reason.trim().slice(0, 200),
      };
      // One mention per brand per message; prefer an opinion over "neutral".
      const key = `${mention.ref}:${brandId}`;
      const existing = byKey.get(key);
      if (!existing || SENTIMENT_RANK[mention.sentiment] > SENTIMENT_RANK[existing.sentiment]) {
        byKey.set(key, mention);
      }
    }
    return [...byKey.values()];
  });

  return perBatch.flat();
}
