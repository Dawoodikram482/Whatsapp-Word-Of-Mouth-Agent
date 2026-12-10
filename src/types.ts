/**
 * Shared data contracts.
 *
 * Every module (parser, extraction, ranking, Q&A, store) talks in these types.
 * They were written first, before any feature code, so parallel work could
 * proceed against a fixed contract. Change them deliberately.
 */

/** Fixed category list. A closed set stops the LLM inventing "coffee" vs "cafés". */
export const CATEGORIES = [
  "coffee",
  "restaurant",
  "bakery",
  "bar",
  "groceries",
  "fitness",
  "shop",
  "service",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const SENTIMENTS = ["recommendation", "complaint", "neutral"] as const;
export type Sentiment = (typeof SENTIMENTS)[number];

/** One line of a WhatsApp export after parsing, before anything is stored. */
export interface ParsedMessage {
  /** Position in the export, 0-based. Used to keep order and build stable IDs. */
  index: number;
  /** ISO 8601 timestamp, interpreted as local time of the exporting phone (no zone in exports). */
  timestamp: string;
  /** Display name or phone number exactly as it appears in the export. */
  author: string;
  /** Message body. Multi-line messages are joined with "\n". */
  text: string;
  /** True for "<Media omitted>", "image omitted" and similar placeholders. */
  isMedia: boolean;
}

/** A message as stored. The author's name is replaced by a salted hash. */
export interface StoredMessage {
  id: string;
  communityId: string;
  timestamp: string;
  authorHash: string;
  text: string;
}

/** One brand/place mention found in one message. */
export interface Mention {
  /** `${messageId}:${brandId}`: re-ingesting the same export overwrites, never duplicates. */
  id: string;
  messageId: string;
  communityId: string;
  authorHash: string;
  timestamp: string;
  brandId: string;
  brandName: string;
  category: Category;
  /** Lower-case city, or null when the conversation doesn't say. */
  city: string | null;
  sentiment: Sentiment;
  /** Short reason in the model's words, e.g. "great flat white, friendly staff". */
  reason: string;
}

/** One row of the word-of-mouth ranking. */
export interface BrandRanking {
  brandId: string;
  brandName: string;
  category: Category;
  city: string | null;
  score: number;
  /** Every mention, including repeats by the same person and neutral ones. */
  mentionCount: number;
  /** Unique people whose latest opinion is positive. */
  positiveCount: number;
  /** Unique people whose latest opinion is negative. */
  negativeCount: number;
  /** A few recent reasons, positive first, for the bot to quote from. */
  topReasons: string[];
}

export interface RankingQuery {
  category?: Category;
  city?: string;
  limit?: number;
}

/** What the bot understood from a user's question. */
export interface QuestionIntent {
  isRecommendationQuestion: boolean;
  category: Category | null;
  city: string | null;
}

export interface BotAnswer {
  text: string;
  intent: QuestionIntent;
  picks: BrandRanking[];
}
