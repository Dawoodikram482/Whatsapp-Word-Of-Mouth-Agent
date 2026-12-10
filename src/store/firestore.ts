import { Firestore, type Query } from "@google-cloud/firestore";
import type { Mention, StoredMessage } from "../types.js";
import type { MentionFilter, Store } from "./store.js";

/**
 * Firestore implementation.
 *
 * Collections:
 *   messages/{messageId}        one stored chat message (author hashed)
 *   mentions/{messageId:brandId} one brand mention, the unit the ranking is built from
 *   brands/{brandId}            display name, category, city: a lookup table for future dashboards
 *   webhook_events/{hashedId}    dedupe record for incoming WhatsApp messages
 *   usage/{day:scope}            question counters for the daily limits
 *
 * Rankings are computed from `mentions` at request time. With a few hundred
 * mentions that's fast and always consistent. Pre-aggregating into a
 * `rankings` collection is the next step once volume grows (see docs).
 */
const BATCH_LIMIT = 400; // Firestore allows 500 writes per batch; leave headroom.

function chunk<T>(xs: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

export class FirestoreStore implements Store {
  private readonly db: Firestore;

  constructor(projectId: string | undefined, databaseId: string) {
    this.db = new Firestore({ projectId, databaseId, ignoreUndefinedProperties: true });
  }

  async saveMessages(messages: StoredMessage[]): Promise<void> {
    for (const part of chunk(messages, BATCH_LIMIT)) {
      const batch = this.db.batch();
      for (const m of part) batch.set(this.db.collection("messages").doc(m.id), m);
      await batch.commit();
    }
  }

  async saveMentions(mentions: Mention[]): Promise<void> {
    for (const part of chunk(mentions, BATCH_LIMIT / 2)) {
      const batch = this.db.batch();
      for (const m of part) {
        batch.set(this.db.collection("mentions").doc(m.id), m);
        batch.set(
          this.db.collection("brands").doc(m.brandId),
          { brandId: m.brandId, name: m.brandName, category: m.category, city: m.city, updatedAt: m.timestamp },
          { merge: true },
        );
      }
      await batch.commit();
    }
  }

  async listMentions(filter: MentionFilter = {}): Promise<Mention[]> {
    // Equality filters on one or two fields need no composite index.
    let q: Query = this.db.collection("mentions");
    if (filter.category) q = q.where("category", "==", filter.category);
    if (filter.city) q = q.where("city", "==", filter.city);
    const snap = await q.get();
    return snap.docs.map((d) => d.data() as Mention);
  }

  async claimWebhookMessage(id: string): Promise<boolean> {
    try {
      // create() fails if the document exists, which makes this an atomic "claim".
      await this.db.collection("webhook_events").doc(id).create({ receivedAt: new Date().toISOString() });
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === 6) return false; // ALREADY_EXISTS
      throw err;
    }
  }

  async incrementUsage(key: string): Promise<number> {
    const ref = this.db.collection("usage").doc(key);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const count = ((snap.get("count") as number | undefined) ?? 0) + 1;
      tx.set(ref, { count });
      return count;
    });
  }
}
