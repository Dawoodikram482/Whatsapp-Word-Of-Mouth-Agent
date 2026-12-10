import type { Mention, StoredMessage } from "../types.js";
import type { MentionFilter, Store } from "./store.js";

/** In-memory store for tests and local development. Data is lost on restart. */
export class MemoryStore implements Store {
  readonly messages = new Map<string, StoredMessage>();
  readonly mentions = new Map<string, Mention>();
  private readonly claimed = new Set<string>();
  private readonly usage = new Map<string, number>();

  async saveMessages(messages: StoredMessage[]): Promise<void> {
    for (const m of messages) this.messages.set(m.id, m);
  }

  async saveMentions(mentions: Mention[]): Promise<void> {
    for (const m of mentions) this.mentions.set(m.id, m);
  }

  async listMentions(filter: MentionFilter = {}): Promise<Mention[]> {
    return [...this.mentions.values()].filter(
      (m) => (!filter.category || m.category === filter.category) && (!filter.city || m.city === filter.city),
    );
  }

  async claimWebhookMessage(id: string): Promise<boolean> {
    if (this.claimed.has(id)) return false;
    this.claimed.add(id);
    return true;
  }

  async incrementUsage(key: string): Promise<number> {
    const count = (this.usage.get(key) ?? 0) + 1;
    this.usage.set(key, count);
    return count;
  }
}
