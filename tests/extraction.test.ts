import { describe, expect, it } from "vitest";
import { buildExtractionPrompt, extractMentions, type ExtractInput } from "../src/extraction/extract.js";
import { FakeLlm } from "./helpers.js";

const msgs = (n: number): ExtractInput[] =>
  Array.from({ length: n }, (_, i) => ({ ref: `m${i}`, authorAlias: `U${(i % 3) + 1}`, text: `message ${i}` }));

describe("extractMentions", () => {
  it("sends messages in batches with earlier messages as context", async () => {
    const llm = new FakeLlm({ extract: { mentions: [] } });
    await extractMentions(llm, msgs(65), { batchSize: 30, contextSize: 5 });
    expect(llm.calls).toHaveLength(3);
    expect(llm.calls[1]?.prompt).toContain("CONTEXT (do not extract from these):");
    expect(llm.calls[1]?.prompt).toContain("[m30]");
    expect(llm.calls[1]?.prompt).not.toContain("[m29]"); // context lines have no ref
  });

  it("normalises names, fills the default city and keeps one mention per brand per message", async () => {
    const llm = new FakeLlm({
      extract: {
        mentions: [
          { messageId: "m0", brandName: "Café Bean Theory", category: "coffee", city: null, sentiment: "neutral", reason: "asked" },
          { messageId: "m0", brandName: "café bean theory", category: "coffee", city: null, sentiment: "recommendation", reason: "great" },
        ],
      },
    });
    const out = await extractMentions(llm, msgs(1), { defaultCity: "Amsterdam" });
    expect(out).toEqual([
      {
        ref: "m0",
        brandId: "cafe-bean-theory",
        brandName: "café bean theory",
        category: "coffee",
        city: "amsterdam",
        sentiment: "recommendation",
        reason: "great",
      },
    ]);
  });

  it("drops mentions that point at messages outside the batch (hallucinated ids)", async () => {
    const llm = new FakeLlm({
      extract: {
        mentions: [
          { messageId: "m99", brandName: "Ghost Café", category: "coffee", city: null, sentiment: "recommendation", reason: "x" },
          { messageId: "m1", brandName: "Real Place", category: "coffee", city: "Utrecht", sentiment: "complaint", reason: "y" },
        ],
      },
    });
    const out = await extractMentions(llm, msgs(2));
    expect(out.map((m) => m.brandName)).toEqual(["Real Place"]);
    expect(out[0]?.city).toBe("utrecht");
  });

  it("rejects replies that don't match the schema", async () => {
    const llm = new FakeLlm({ extract: { mentions: [{ messageId: "m0", brandName: "X", category: "spaceships" }] } });
    await expect(extractMentions(llm, msgs(1))).rejects.toThrow();
  });

  it("never puts real names in the prompt, only aliases", () => {
    const prompt = buildExtractionPrompt([{ ref: "m0", authorAlias: "U1", text: "hi" }], [], null);
    expect(prompt).toBe("Community default city: none\n\nMESSAGES:\n[m0] (U1) hi");
  });
});
