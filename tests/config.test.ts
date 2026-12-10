import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const env = { API_KEY: "a".repeat(48), AUTHOR_HASH_SALT: "b".repeat(48) };

describe("loadConfig", () => {
  it("starts with only the two generated secrets set", () => {
    expect(loadConfig(env)).toMatchObject({ LLM_PROVIDER: "mock", STORE: "memory", MAX_QUESTIONS_PER_DAY: 300 });
  });

  it.each(["API_KEY", "AUTHOR_HASH_SALT"])("refuses the public placeholder for %s", (name) => {
    expect(() => loadConfig({ ...env, [name]: "change-me-to-a-long-random-string" })).toThrow(/placeholder/);
  });
});
