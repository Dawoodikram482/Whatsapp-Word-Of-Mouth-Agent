import type { BrandRanking, Mention, RankingQuery } from "../types.js";

/**
 * Word-of-mouth ranking.
 *
 * Rules (each one is a deliberate choice, see docs):
 * 1. One person, one vote per brand. We count unique authors, not messages,
 *    so one enthusiastic member can't push a place to the top.
 * 2. A person's latest opinion wins. If someone recommended a café in March
 *    and complained in June, they count as negative.
 * 3. Neutral mentions add to mentionCount (awareness) but not to the score.
 * 4. Score = smoothed positive share × log(1 + positive people):
 *
 *      score = (pos + 1) / (pos + neg + 2) × ln(1 + pos)
 *
 *    The first part is the share of positive opinions, pulled towards 50%
 *    when there are few opinions (Laplace smoothing), so 1/1 positive doesn't
 *    beat 9/10. The second part rewards breadth: more people recommending
 *    means more confidence, with diminishing returns. A place nobody
 *    recommends scores 0.
 */
export function scoreOf(pos: number, neg: number): number {
  const share = (pos + 1) / (pos + neg + 2);
  return Math.round(share * Math.log(1 + pos) * 1000) / 1000;
}

type GroupKey = string;

function groupKey(m: Pick<Mention, "brandId" | "category" | "city">): GroupKey {
  return `${m.brandId}|${m.category}|${m.city ?? ""}`;
}

export function rankMentions(mentions: Mention[], query: RankingQuery = {}): BrandRanking[] {
  const filtered = mentions.filter(
    (m) =>
      (!query.category || m.category === query.category) &&
      (!query.city || m.city === query.city.toLowerCase()),
  );

  // Oldest first, so later opinions overwrite earlier ones.
  const sorted = [...filtered].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  interface Acc {
    sample: Mention;
    names: Map<string, number>;
    mentionCount: number;
    latestByAuthor: Map<string, Mention>;
  }
  const groups = new Map<GroupKey, Acc>();

  for (const m of sorted) {
    const key = groupKey(m);
    let acc = groups.get(key);
    if (!acc) {
      acc = { sample: m, names: new Map(), mentionCount: 0, latestByAuthor: new Map() };
      groups.set(key, acc);
    }
    acc.mentionCount++;
    acc.names.set(m.brandName, (acc.names.get(m.brandName) ?? 0) + 1);
    if (m.sentiment !== "neutral") acc.latestByAuthor.set(m.authorHash, m);
  }

  const rows: BrandRanking[] = [];
  for (const acc of groups.values()) {
    const opinions = [...acc.latestByAuthor.values()];
    const positives = opinions.filter((o) => o.sentiment === "recommendation");
    const negatives = opinions.filter((o) => o.sentiment === "complaint");
    // Display the spelling people use most.
    const brandName = [...acc.names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? acc.sample.brandName;
    const recent = (xs: Mention[]) => [...xs].reverse().map((x) => x.reason).filter(Boolean);
    const topReasons = [...new Set([...recent(positives), ...recent(negatives)])].slice(0, 3);

    rows.push({
      brandId: acc.sample.brandId,
      brandName,
      category: acc.sample.category,
      city: acc.sample.city,
      score: scoreOf(positives.length, negatives.length),
      mentionCount: acc.mentionCount,
      positiveCount: positives.length,
      negativeCount: negatives.length,
      topReasons,
    });
  }

  rows.sort(
    (a, b) =>
      b.score - a.score ||
      b.positiveCount - a.positiveCount ||
      b.mentionCount - a.mentionCount ||
      a.brandName.localeCompare(b.brandName),
  );

  return query.limit ? rows.slice(0, query.limit) : rows;
}
