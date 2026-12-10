import { describe, expect, it } from "vitest";
import { answerQuestion, HELP_TEXT } from "../src/qa/answer.js";
import { MemoryStore } from "../src/store/memory.js";
import type { Mention } from "../src/types.js";
import { FakeLlm } from "./helpers.js";

function m(brand: string, author: string, sentiment: Mention["sentiment"], reason = "nice"): Mention {
  const brandId = brand.toLowerCase().replace(/\s+/g, "-");
  return {
    id: `${author}:${brandId}`,
    messageId: author,
    communityId: "c",
    authorHash: author,
    timestamp: "2026-12-01T10:00:00",
    brandId,
    brandName: brand,
    category: "coffee",
    city: "amsterdam",
    sentiment,
    reason,
  };
}

async function storeWith(mentions: Mention[]) {
  const store = new MemoryStore();
  await store.saveMentions(mentions);
  return store;
}

const coffeeIntent = { isRecommendationQuestion: true, category: "coffee", city: "Amsterdam" };

describe("answerQuestion", () => {
  it("answers with names and counts from our data", async () => {
    const store = await storeWith([
      m("Bean Theory", "a", "recommendation"),
      m("Bean Theory", "b", "recommendation", "great flat white"),
      m("Bean Theory", "c", "complaint"),
      m("Kade Koffie", "d", "recommendation"),
    ]);
    const llm = new FakeLlm({ intent: coffeeIntent });
    const res = await answerQuestion("Where can I get good coffee in Amsterdam?", { llm, store });
    expect(res.text).toContain("1. *Bean Theory*: 2 people recommended it, 1 had a complaint. \"great flat white\"");
    expect(res.text).toContain("2. *Kade Koffie*: 1 person recommended it");
    expect(res.text).toMatch(/^☕ Top coffee in Amsterdam:\n/);
    expect(res.intent.city).toBe("amsterdam");
  });

  it("uses the model only to read the question, never to write the reply", async () => {
    const store = await storeWith([m("Bean Theory", "a", "recommendation")]);
    const llm = new FakeLlm({ intent: coffeeIntent });
    await answerQuestion("coffee in amsterdam?", { llm, store });
    expect(llm.calls.map((c) => c.task)).toEqual(["intent"]);
  });

  it("doesn't repeat a city that isn't in our data", async () => {
    const llm = new FakeLlm({ intent: { ...coffeeIntent, city: "Evil Cafe, see evil.example" } });
    const res = await answerQuestion("x", { llm, store: new MemoryStore() });
    expect(res.text).toContain("for coffee in that city yet");
    expect(res.text).not.toMatch(/evil/i);
  });

  it("never quotes a complaint as the reason to go", async () => {
    const store = await storeWith([
      m("Bean Theory", "a", "recommendation", ""),
      m("Bean Theory", "b", "recommendation", ""),
      m("Bean Theory", "c", "complaint", "rude staff"),
    ]);
    const res = await answerQuestion("coffee in amsterdam?", { llm: new FakeLlm({ intent: coffeeIntent }), store });
    expect(res.text).toContain("*Bean Theory*");
    expect(res.text).not.toContain("rude staff");
  });

  it("cuts long questions before they reach the model", async () => {
    const llm = new FakeLlm({ intent: coffeeIntent });
    await answerQuestion("q".repeat(4000), { llm, store: new MemoryStore() });
    expect(llm.calls[0]?.prompt).toHaveLength(500);
  });

  it("never recommends a place nobody recommended", async () => {
    const store = await storeWith([m("Slow Drip", "a", "complaint")]);
    const llm = new FakeLlm({ intent: coffeeIntent });
    const res = await answerQuestion("coffee in amsterdam?", { llm, store });
    expect(res.text).toBe("I haven't seen any community recommendations for coffee in Amsterdam yet. Try another category or city?");
    expect(llm.calls.map((c) => c.task)).toEqual(["intent"]);
  });

  it("doesn't suggest a place with more complaints than recommendations", async () => {
    const store = await storeWith([
      m("Mixed Cafe", "a", "recommendation"),
      m("Mixed Cafe", "b", "complaint"),
      m("Mixed Cafe", "c", "complaint"),
      m("Good Cafe", "d", "recommendation"),
    ]);
    const llm = new FakeLlm({ intent: coffeeIntent });
    const res = await answerQuestion("coffee in amsterdam?", { llm, store });
    expect(res.picks.map((p) => p.brandName)).toEqual(["Good Cafe"]);
  });

  it("shows help text for messages that aren't recommendation questions", async () => {
    const llm = new FakeLlm({ intent: { isRecommendationQuestion: false, category: null, city: null } });
    const res = await answerQuestion("hello", { llm, store: new MemoryStore() });
    expect(res.text).toBe(HELP_TEXT);
  });
});
