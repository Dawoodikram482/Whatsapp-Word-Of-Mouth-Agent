import { z } from "zod";

/**
 * All configuration comes from environment variables, validated once at start-up.
 * On Cloud Run the secret values (tokens, keys) are injected from Secret Manager
 * as env vars, so the code never reads secrets any other way.
 */
const schema = z.object({
  PORT: z.coerce.number().default(8080),

  /** "gemini" calls Vertex AI. "mock" is an offline keyword extractor for local dev and demos. */
  LLM_PROVIDER: z.enum(["gemini", "mock"]).default("mock"),
  GOOGLE_CLOUD_PROJECT: z.string().optional(),
  GOOGLE_CLOUD_LOCATION: z.string().default("global"),
  GEMINI_MODEL: z.string().default("gemini-3.1-flash-lite"),

  /** "firestore" for real storage, "memory" for local runs and tests. */
  STORE: z.enum(["firestore", "memory"]).default("memory"),
  FIRESTORE_DATABASE_ID: z.string().default("(default)"),

  /** Shared secret for POST /ingest and POST /ask (sent as the x-api-key header). */
  API_KEY: z.string().min(16, "API_KEY must be at least 16 characters"),
  /** Salt for hashing author names. Changing it breaks unique-person counts across ingests. */
  AUTHOR_HASH_SALT: z.string().min(16, "AUTHOR_HASH_SALT must be at least 16 characters"),

  /** WhatsApp Cloud API. Optional so the app runs without WhatsApp; /webhook is disabled then. */
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_APP_SECRET: z.string().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  GRAPH_API_VERSION: z.string().default("v23.0"),
});

export type Config = z.infer<typeof schema> & { whatsappEnabled: boolean };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  const c = parsed.data;
  if (c.LLM_PROVIDER === "gemini" && !c.GOOGLE_CLOUD_PROJECT) {
    throw new Error("GOOGLE_CLOUD_PROJECT is required when LLM_PROVIDER=gemini");
  }
  const whatsappEnabled = Boolean(
    c.WHATSAPP_VERIFY_TOKEN && c.WHATSAPP_APP_SECRET && c.WHATSAPP_ACCESS_TOKEN && c.WHATSAPP_PHONE_NUMBER_ID,
  );
  return { ...c, whatsappEnabled };
}
