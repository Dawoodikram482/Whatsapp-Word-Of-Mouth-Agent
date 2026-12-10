import { describe, expect, it } from "vitest";
import { rankMentions, scoreOf } from "../src/ranking/rank.js";
import type { Mention, Sentiment } from "../src/types.js";

let n = 0;
function mention(brand: string, author: string, sentiment: Sentiment, extra: Partial<Mention> = {}): Mention {
  n++;
  return {
    id: `id${n}`,
    messageId: `msg${n}`,
    communityId: "c1",
    authorHash: author,
    timestamp: `2026-12-01T10:${String(n % 60).padStart(2, "0")}:00`,
    brandId: brand.toLowerCase().replace(/\s+/g, "-"),
    brandName: brand,
    category: "coffee",
    city: "amsterdam",
    sentiment,
    reason: `${sentiment} ${n}`,
    ...extra,
  };
}

describe("scoreOf", () => {
  it("is 0 when nobody recommends", () => {
    expect(scoreOf(0, 0)).toBe(0);
    expect(scoreOf(0, 5)).toBe(0);
  });

  it("rewards breadth: 9 of 10 beats 1 of 1", () => {
    expect(scoreOf(9, 1)).toBeGreaterThan(scoreOf(1, 0));
  });

  it("penalises complaints", () => {
    expect(scoreOf(5, 0)).toBeGreaterThan(scoreOf(5, 3));
  });
});

describe("rankMentions", () => {
  it("counts unique people, not messages", () => {
    const rows = rankMentions([
      mention("Bean Theory", "a", "recommendation"),
      mention("Bean Theory", "a", "recommendation"),
      mention("Bean Theory", "a", "recommendation"),
      mention("Kade", "b", "recommendation"),
      mention("Kade", "c", "recommendation"),
    ]);
    expect(rows[0]).toMatchObject({ brandName: "Kade", positiveCount: 2, mentionCount: 2 });
    expect(rows[1]).toMatchObject({ brandName: "Bean Theory", positiveCount: 1, mentionCount: 3 });
  });

  it("uses each person's latest opinion", () => {
    const rows = rankMentions([
      mention("Bean Theory", "a", "recommendation", { timestamp: "2026-03-01T10:00:00" }),
      mention("Bean Theory", "a", "complaint", { timestamp: "2026-06-01T10:00:00" }),
    ]);
    expect(rows[0]).toMatchObject({ positiveCount: 0, negativeCount: 1, score: 0 });
  });

  it("ignores neutral mentions in the score but counts them as mentions", () => {
    const rows = rankMentions([
      mention("Bean Theory", "a", "recommendation"),
      mention("Bean Theory", "b", "neutral"),
    ]);
    expect(rows[0]).toMatchObject({ mentionCount: 2, positiveCount: 1, negativeCount: 0 });
  });

  it("a neutral mention doesn't erase an earlier opinion", () => {
    const rows = rankMentions([
      mention("Bean Theory", "a", "recommendation", { timestamp: "2026-03-01T10:00:00" }),
      mention("Bean Theory", "a", "neutral", { timestamp: "2026-06-01T10:00:00" }),
    ]);
    expect(rows[0]?.positiveCount).toBe(1);
  });

  it("filters by category and city", () => {
    const all = [
      mention("Bean Theory", "a", "recommendation"),
      mention("Molenbrood", "a", "recommendation", { category: "bakery" }),
      mention("Maasbrew", "a", "recommendation", { city: "rotterdam" }),
    ];
    expect(rankMentions(all, { category: "coffee", city: "amsterdam" }).map((r) => r.brandName)).toEqual(["Bean Theory"]);
    expect(rankMentions(all, { city: "ROTTERDAM" }).map((r) => r.brandName)).toEqual(["Maasbrew"]);
  });

  it("orders by score, then name, and respects limit", () => {
    const rows = rankMentions(
      [
        mention("B", "a", "recommendation"),
        mention("A", "b", "recommendation"),
        mention("C", "c", "recommendation"),
        mention("C", "d", "recommendation"),
      ],
      { limit: 2 },
    );
    expect(rows.map((r) => r.brandName)).toEqual(["C", "A"]);
  });

  it("shows the most common spelling of a brand", () => {
    const rows = rankMentions([
      mention("Bean Theory", "a", "recommendation", { brandId: "bean-theory" }),
      mention("Bean Theory", "b", "recommendation", { brandId: "bean-theory" }),
      mention("bean theory", "c", "recommendation", { brandId: "bean-theory" }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.brandName).toBe("Bean Theory");
  });

  it("keeps the same brand in different cities as separate rows", () => {
    const rows = rankMentions([
      mention("Chain Coffee", "a", "recommendation", { city: "amsterdam" }),
      mention("Chain Coffee", "b", "recommendation", { city: "utrecht" }),
    ]);
    expect(rows).toHaveLength(2);
  });

  it("returns positive reasons first", () => {
    const rows = rankMentions([
      mention("Bean Theory", "a", "complaint", { reason: "too slow" }),
      mention("Bean Theory", "b", "recommendation", { reason: "great flat white" }),
    ]);
    expect(rows[0]?.topReasons).toEqual(["great flat white", "too slow"]);
  });
});
