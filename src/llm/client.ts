import { z } from "zod";

/**
 * The one seam between the app and any language model.
 *
 * Every LLM call in the app asks for JSON that matches a zod schema. The
 * provider is told the schema (Gemini's structured output), and the reply is
 * validated again with zod, because "structured output" lowers the error rate
 * but doesn't make it zero.
 *
 * `task` and `input` carry the same information as the prompt in structured
 * form. Real providers ignore them; the offline mock and the tests use them.
 */
export type LlmTask = "extract" | "intent" | "answer";

export interface JsonRequest<T> {
  task: LlmTask;
  system: string;
  prompt: string;
  input: unknown;
  schema: z.ZodType<T>;
  temperature?: number;
}

export interface LlmClient {
  readonly name: string;
  generateJson<T>(req: JsonRequest<T>): Promise<T>;
}

export class LlmOutputError extends Error {
  constructor(
    message: string,
    readonly raw: string,
  ) {
    super(message);
    this.name = "LlmOutputError";
  }
}

/** Parse and validate model output. Strips ``` fences in case a model adds them anyway. */
export function parseJsonReply<T>(raw: string, schema: z.ZodType<T>): T {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new LlmOutputError("Model reply was not valid JSON", raw);
  }
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new LlmOutputError(`Model reply did not match schema: ${result.error.issues[0]?.message}`, raw);
  }
  return result.data;
}
