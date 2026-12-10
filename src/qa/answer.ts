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

export const answerSchema = z.object({
  intro: z.string().describe("One short friendly sentence introducing the picks, max 20 words"),
  picks: z.array(
    z.object({
      brandId: z.string().describe("Must be a brandId from the list you were given"),
      note: z.string().describe("Why people like it, based only on the given reasons, max 12 words"),
    }),
  ),
});

export const ANSWER_SYSTEM = `You write short WhatsApp replies for a recommendation bot.
You get the user's question and a list of places that community members recommended, with the reasons they gave.
Rules:
- Only use places from the list, identified by brandId. Never add other places.
- Base each note only on the reasons given. Don't invent facts like prices or opening hours.
- Keep the order of the list. Reply in the language of the question (English or Dutch).`;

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
 * Render the reply. Names and counts always come from our data, never from the
 * model, so the bot can't make up a place or inflate a number.
 */
export function renderAnswer(intent: QuestionIntent, picks: BrandRanking[], intro: string, notes: Map<string, string>): string {
  const what = intent.category ?? "places";
  const where = intent.city ? ` in ${titleCase(intent.city)}` : "";
  const header = `${EMOJI[intent.category ?? "other"]} ${intro}`.trim();
  const lines = picks.map((p, i) => {
    const note = notes.get(p.brandId);
    return `${i + 1}. *${p.brandName}*: ${peopleLine(p)}${note ? `. "${note}"` : ""}`;
  });
  return [header || `Top ${what}${where}:`, ...lines, "", "Based on community conversations."].join("\n");
}

export function noDataText(intent: QuestionIntent): string {
  const what = intent.category ?? "that";
  const where = intent.city ? ` in ${titleCase(intent.city)}` : "";
  return `I haven't seen any community recommendations for ${what}${where} yet. Try another category or city?`;
}

export async function answerQuestion(question: string, deps: { llm: LlmClient; store: Store }): Promise<BotAnswer> {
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
    return { text: noDataText(intent), intent, picks: [] };
  }

  const facts = picks.map((p) => ({
    brandId: p.brandId,
    name: p.brandName,
    recommendedBy: p.positiveCount,
    complaints: p.negativeCount,
    reasons: p.topReasons,
  }));

  let intro = "";
  const notes = new Map<string, string>();
  try {
    const written = await deps.llm.generateJson({
      task: "answer",
      system: ANSWER_SYSTEM,
      prompt: `Question: ${question}\n\nPlaces (in ranking order):\n${JSON.stringify(facts, null, 2)}`,
      input: { question, facts },
      schema: answerSchema,
      temperature: 0.3,
    });
    intro = written.intro;
    const allowed = new Set(picks.map((p) => p.brandId));
    // Grounding check: drop any note about a brand that isn't in our list.
    for (const p of written.picks) if (allowed.has(p.brandId)) notes.set(p.brandId, p.note);
  } catch {
    // If the wording step fails, still answer, with plain wording.
  }

  return { text: renderAnswer(intent, picks, intro, notes), intent, picks };
}
