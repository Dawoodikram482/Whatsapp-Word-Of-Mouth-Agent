import type { ExtractInput, ExtractionResult } from "../extraction/extract.js";
import { type Category, type Sentiment } from "../types.js";
import type { JsonRequest, LlmClient } from "./client.js";
import { MOCK_PLACES, type MockPlace } from "./mockPlaces.js";

/**
 * Offline stand-in for the LLM (LLM_PROVIDER=mock).
 *
 * It is deliberately simple: keyword matching against the fictional place list
 * and small positive/negative word lists. It exists so that:
 * - anyone can clone the repo and run the full pipeline with no cloud account;
 * - the demo works if Vertex AI isn't set up yet;
 * - CI never calls a paid API.
 *
 * It is NOT the real extraction. Gemini handles sarcasm, Dutch, typos and
 * unknown places; this does not. Output still goes through the same zod schema.
 */

const POSITIVE = [
  "love", "great", "best", "recommend", "amazing", "fantastic", "favourite", "favorite", "delicious",
  "so good", "worth", "excellent", "aanrader", "lekker", "heerlijk", "top", "+1", "perfect", "friendly",
  "go-to", "never disappoints",
];
const NEGATIVE = [
  "avoid", "terrible", "rude", "overpriced", "disappointing", "disappointed", "worst", "never again",
  "too slow", "meh", "not great", "not worth", "went downhill", "gone downhill", "stale", "burnt", "cold coffee",
];

const CATEGORY_WORDS: [Category, string[]][] = [
  ["coffee", ["coffee", "koffie", "flat white", "latte", "cappuccino", "espresso", "café", "cafe"]],
  ["bakery", ["bakery", "bakker", "bread", "brood", "croissant", "pastry", "pastries"]],
  ["restaurant", ["restaurant", "dinner", "lunch", "eat", "eten", "food", "ramen", "pho"]],
  ["bar", ["bar", "beer", "bier", "drinks", "borrel", "cocktail", "pub"]],
  ["groceries", ["groceries", "supermarket", "market", "markt", "vegetables"]],
  ["fitness", ["gym", "fitness", "yoga", "workout", "sport"]],
];
const CITIES = ["amsterdam", "utrecht", "rotterdam", "den haag", "the hague", "haarlem", "eindhoven", "diemen"];

function has(text: string, word: string): boolean {
  if (/^[a-z]/.test(word) && /[a-z]$/.test(word)) {
    return new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);
  }
  return text.toLowerCase().includes(word);
}

function sentimentOf(text: string): Sentiment {
  if (NEGATIVE.some((w) => has(text, w))) return "complaint";
  if (POSITIVE.some((w) => has(text, w))) return "recommendation";
  return "neutral";
}

function placesIn(text: string) {
  return MOCK_PLACES.filter((p) => p.aliases.some((a) => has(text, a)));
}

/** The line that names the place (for multi-line lists), cut to about 10 words. */
function reasonFrom(text: string, place?: MockPlace): string {
  const lines = text.split("\n");
  const line = (place && lines.find((l) => place.aliases.some((a) => has(l, a)))) || lines[0] || text;
  return line.replace(/^[-*•\s]+/, "").replace(/\s+/g, " ").split(" ").slice(0, 10).join(" ");
}

export class MockLlmClient implements LlmClient {
  readonly name = "mock";

  async generateJson<T>(req: JsonRequest<T>): Promise<T> {
    const out = this.answer(req);
    // Same validation path as a real model reply.
    return req.schema.parse(out);
  }

  private answer(req: JsonRequest<unknown>): unknown {
    switch (req.task) {
      case "extract":
        return this.extract(req.input as { batch: ExtractInput[]; context: ExtractInput[] });
      case "intent":
        return this.intent((req.input as { question: string }).question);
      case "answer": {
        const { facts } = req.input as { facts: { brandId: string; reasons: string[] }[] };
        return {
          intro: "Here's what the community recommends:",
          picks: facts.map((f) => ({ brandId: f.brandId, note: f.reasons[0] ?? "" })),
        };
      }
    }
  }

  private extract({ batch, context }: { batch: ExtractInput[]; context: ExtractInput[] }): ExtractionResult {
    const mentions: ExtractionResult["mentions"] = [];
    // Remember the last place named, to attribute replies like "+1, love that place".
    let lastPlaces = context.flatMap((m) => placesIn(m.text)).slice(-1);
    let sinceLast = 0;

    for (const m of batch) {
      const found = placesIn(m.text);
      const sentiment = sentimentOf(m.text);
      if (found.length > 0) {
        for (const p of found) {
          mentions.push({
            messageId: m.ref,
            brandName: p.name,
            category: p.category,
            city: p.city,
            sentiment,
            reason: reasonFrom(m.text, p),
          });
        }
        lastPlaces = found.slice(-1);
        sinceLast = 0;
      } else if (sentiment !== "neutral" && lastPlaces.length > 0 && sinceLast < 2 && /\b(that|their|there|it|same|agree|\+1)\b/i.test(m.text)) {
        const p = lastPlaces[0]!;
        mentions.push({ messageId: m.ref, brandName: p.name, category: p.category, city: p.city, sentiment, reason: reasonFrom(m.text) });
        sinceLast++;
      } else {
        sinceLast++;
      }
    }
    return { mentions };
  }

  private intent(question: string) {
    const q = question.toLowerCase();
    const category = CATEGORY_WORDS.find(([, words]) => words.some((w) => has(q, w)))?.[0] ?? null;
    const cityRaw = CITIES.find((c) => q.includes(c)) ?? null;
    const city = cityRaw === "the hague" ? "den haag" : cityRaw;
    const asks = /\b(where|recommend|best|tips?|good|waar|aanrader|any|suggest)\b/.test(q) || q.includes("?");
    return { isRecommendationQuestion: Boolean(category) && asks, category, city };
  }
}
