import type { JsonRequest, LlmClient, LlmTask } from "../src/llm/client.js";

/**
 * Fake LLM for tests: returns canned replies per task and records every request.
 * The reply still goes through the request's zod schema, like a real reply.
 */
export class FakeLlm implements LlmClient {
  readonly name = "fake";
  readonly calls: JsonRequest<unknown>[] = [];

  constructor(private readonly replies: Partial<Record<LlmTask, unknown | ((req: JsonRequest<unknown>) => unknown)>>) {}

  async generateJson<T>(req: JsonRequest<T>): Promise<T> {
    this.calls.push(req as JsonRequest<unknown>);
    const reply = this.replies[req.task];
    if (reply === undefined) throw new Error(`FakeLlm has no reply for task ${req.task}`);
    const value = typeof reply === "function" ? (reply as (r: JsonRequest<unknown>) => unknown)(req as JsonRequest<unknown>) : reply;
    return req.schema.parse(value);
  }
}

export const TEST_CONFIG = {
  API_KEY: "test-api-key-123456",
  AUTHOR_HASH_SALT: "test-salt-1234567890",
  WHATSAPP_VERIFY_TOKEN: "verify-me",
  WHATSAPP_APP_SECRET: "app-secret",
  whatsappEnabled: true,
  MAX_QUESTIONS_PER_SENDER_PER_DAY: 20,
  MAX_QUESTIONS_PER_DAY: 300,
};
