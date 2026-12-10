import { z } from "zod";
import type { LlmClient } from "../llm/client.js";
import { normalizeCity } from "../normalize.js";
import { rankMentions } from "../ranking/rank.js";
import type { Store } from "../store/store.js";
import { type BotAnswer, type BrandRanking, CATEGORIES, type QuestionIntent } from "../types.js";

export const intentSchema = z.object({
  isRecommendationQuestion: z
    .boolean()
    .describe("true if the user asks where to go, what to buy or which business to use"),
  category: z.enum(CATEGORIES).nullable(),
  city: z.string().nullable(),
});

export const INTENT_SYSTEM = `You read one WhatsApp message sent to a recommendation bot and extract what the user is looking for.
category must be one of: ${CATEGORIES.join(", ")}, or null if unclear.
city is the city they ask about, or null if they don't say.
The user may write in English or Dutch.`;

/** Longer questions are cut, so one message can't be used to send a huge prompt. */
export const MAX_QUESTION_LENGTH = 500;

const MAX_PICKS = 3;

const EMOJI: Record<string, string> = {
  coffee: "☕",
  restaurant: "🍽️",
  bakery: "🥐",
  bar: "🍻",
  groceries: "🛒",
  fitness: "🏋️",
  shop: "🛍️",
  service: "🛠️",
  other: "📍",
};

function titleCase(s: string): string {
  return s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

function peopleLine(r: BrandRanking): string {
  const people = `${r.positiveCount} ${r.positiveCount === 1 ? "person" : "people"} recommended it`;
  return r.negativeCount > 0
    ? `${people}, ${r.negativeCount} had a complaint`
    : people;
}

export const HELP_TEXT =
  "Hi! 👋 I answer questions like \"Where can I get good coffee in Amsterdam?\" using what local WhatsApp communities recommend.";

/**
 * Render the reply. Nothing here is written by the model at question time:
 * names, counts and quoted reasons come from stored data, the rest is fixed
 * text. So a question can't make the bot say something or name a new place.
 */
export function renderAnswer(intent: QuestionIntent, picks: BrandRanking[], quotes: Map<BrandRanking, string>): string {
  const what = intent.category ?? "places";
  const where = intent.city ? ` in ${titleCase(intent.city)}` : "";
  const lines = picks.map((p, i) => {
    const quote = quotes.get(p);
    return `${i + 1}. *${p.brandName}*: ${peopleLine(p)}${quote ? `. "${quote}"` : ""}`;
  });
  return [`${EMOJI[intent.category ?? "other"]} Top ${what}${where}:`, ...lines, "", "Based on community conversations."].join("\n");
}

/** The city comes from the model's reading of the question, so it's only repeated if our data has it. */
export function noDataText(intent: QuestionIntent, cityInData: boolean): string {
  const what = intent.category ?? "that";
  const where = intent.city ? ` in ${cityInData ? titleCase(intent.city) : "that city"}` : "";
  return `I haven't seen any community recommendations for ${what}${where} yet. Try another category or city?`;
}

export async function answerQuestion(rawQuestion: string, deps: { llm: LlmClient; store: Store }): Promise<BotAnswer> {
  const question = rawQuestion.slice(0, MAX_QUESTION_LENGTH);
  const raw = await deps.llm.generateJson({
    task: "intent",
    system: INTENT_SYSTEM,
    prompt: question,
    input: { question },
    schema: intentSchema,
  });
  const intent: QuestionIntent = { ...raw, city: normalizeCity(raw.city) };

  if (!intent.isRecommendationQuestion) {
    return { text: HELP_TEXT, intent, picks: [] };
  }

  const mentions = await deps.store.listMentions({
    category: intent.category ?? undefined,
    city: intent.city ?? undefined,
  });
  // Only suggest places the community likes on balance: more people for than against.
  const picks = rankMentions(mentions)
    .filter((r) => r.positiveCount > r.negativeCount)
    .slice(0, MAX_PICKS);

  if (picks.length === 0) {
    return { text: noDataText(intent, mentions.length > 0), intent, picks: [] };
  }

  // Quote the most recent reason that came from a recommendation, never from a complaint.
  const quotes = new Map<BrandRanking, string>();
  for (const p of picks) {
    const praise = new Set(
      mentions
        .filter((m) => m.sentiment === "recommendation" && m.brandId === p.brandId && m.category === p.category && m.city === p.city)
        .map((m) => m.reason),
    );
    const quote = p.topReasons.find((r) => praise.has(r));
    if (quote) quotes.set(p, quote);
  }

  return { text: renderAnswer(intent, picks, quotes), intent, picks };
}
