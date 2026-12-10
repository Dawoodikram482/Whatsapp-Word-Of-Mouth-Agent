import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { type JsonRequest, type LlmClient, LlmOutputError, parseJsonReply } from "./client.js";

/**
 * Gemini on Vertex AI through the Google Gen AI SDK (@google/genai).
 *
 * Why this SDK: the older @google-cloud/vertexai package had its generative AI
 * module removed in June 2026. @google/genai is the replacement and talks to
 * Vertex AI when `vertexai: true` is set.
 *
 * Auth: no API key. On Cloud Run the service account's identity is used
 * automatically (Application Default Credentials). Locally, run
 * `gcloud auth application-default login` once.
 */
export class GeminiClient implements LlmClient {
  readonly name: string;
  private readonly ai: GoogleGenAI;

  constructor(
    project: string,
    location: string,
    private readonly model: string,
  ) {
    this.ai = new GoogleGenAI({ vertexai: true, project, location });
    this.name = `gemini:${model}`;
  }

  async generateJson<T>(req: JsonRequest<T>): Promise<T> {
    // Gemini accepts a subset of JSON Schema; drop the "$schema" meta key to be safe.
    const { $schema: _meta, ...jsonSchema } = z.toJSONSchema(req.schema, { target: "draft-2020-12" });
    // One retry: a malformed reply is usually a one-off.
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await this.ai.models.generateContent({
        model: this.model,
        contents: req.prompt,
        config: {
          systemInstruction: req.system,
          temperature: req.temperature ?? 0,
          responseMimeType: "application/json",
          responseJsonSchema: jsonSchema,
        },
      });
      const raw = response.text ?? "";
      try {
        return parseJsonReply(raw, req.schema);
      } catch (err) {
        lastError = err;
        if (!(err instanceof LlmOutputError)) throw err;
      }
    }
    throw lastError;
  }
}
