import type { Category, Mention, StoredMessage } from "../types.js";

export interface MentionFilter {
  category?: Category;
  city?: string;
}

/**
 * Storage contract. Two implementations: Firestore (deployed) and in-memory
 * (tests and local runs). Routes and services only see this interface.
 */
export interface Store {
  saveMessages(messages: StoredMessage[]): Promise<void>;
  /** Upserts by mention.id, so re-ingesting the same export doesn't double count. */
  saveMentions(mentions: Mention[]): Promise<void>;
  listMentions(filter?: MentionFilter): Promise<Mention[]>;
  /**
   * Atomically claim a WhatsApp message ID (hashed by the caller). Returns false if it was already
   * claimed. Meta retries webhooks, so this stops duplicate answers.
   */
  claimWebhookMessage(id: string): Promise<boolean>;
  /** Atomically add one to a usage counter and return the new value. Used for daily limits. */
  incrementUsage(key: string): Promise<number>;
}
