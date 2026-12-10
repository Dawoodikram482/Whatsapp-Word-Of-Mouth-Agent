import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import type { Config } from "./config.js";
import { ingestExport } from "./ingest.js";
import type { LlmClient } from "./llm/client.js";
import { log, maskPhone } from "./log.js";
import { answerQuestion } from "./qa/answer.js";
import { rankMentions } from "./ranking/rank.js";
import type { Store } from "./store/store.js";
import { CATEGORIES } from "./types.js";
import { extractIncomingMessages } from "./whatsapp/payload.js";
import type { MessageSender } from "./whatsapp/sender.js";
import { safeEqual, verifyHandshake, verifySignature } from "./whatsapp/verify.js";

export interface AppDeps {
  config: Pick<
    Config,
    "API_KEY" | "AUTHOR_HASH_SALT" | "WHATSAPP_VERIFY_TOKEN" | "WHATSAPP_APP_SECRET" | "whatsappEnabled"
  >;
  llm: LlmClient;
  store: Store;
  sender?: MessageSender;
}

type RawRequest = Request & { rawBody?: Buffer };

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const rankingQuery = z.object({
  category: z.enum(CATEGORIES).optional(),
  city: z
    .string()
    .trim()
    .toLowerCase()
    .optional()
    .transform((c) => (c ? c : undefined)),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const ingestFields = z.object({
  communityId: z
    .string()
    .regex(/^[a-z0-9-]{3,64}$/, "communityId: 3-64 chars, lower-case letters, digits and dashes"),
  city: z.string().trim().min(1).optional(),
});

const askBody = z.object({ question: z.string().trim().min(1).max(500) });

export function createApp(deps: AppDeps) {
  const app = express();
  app.disable("x-powered-by");

  const requireApiKey = (req: Request, res: Response, next: NextFunction) => {
    const key = req.header("x-api-key");
    if (!key || !safeEqual(key, deps.config.API_KEY)) {
      res.status(401).json({ error: "Missing or invalid x-api-key header" });
      return;
    }
    next();
  };

  app.get("/healthz", (_req, res) => {
    res.json({ ok: true, llm: deps.llm.name, whatsapp: deps.config.whatsappEnabled });
  });

  // Tiny read-only page that renders /rankings.
  app.use(express.static(publicDir));

  app.get("/rankings", async (req, res, next) => {
    try {
      const parsed = rankingQuery.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message, categories: CATEGORIES });
        return;
      }
      const { category, city, limit } = parsed.data;
      const mentions = await deps.store.listMentions({ category, city });
      const rankings = rankMentions(mentions, { limit });
      res.json({ category: category ?? null, city: city ?? null, count: rankings.length, rankings });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    "/ingest",
    requireApiKey,
    upload.single("file"),
    express.text({ type: "text/plain", limit: "5mb" }),
    async (req, res, next) => {
      try {
        const fields = ingestFields.safeParse({ ...req.query, ...(req.body && typeof req.body === "object" ? req.body : {}) });
        if (!fields.success) {
          res.status(400).json({ error: fields.error.issues[0]?.message });
          return;
        }
        const content = req.file ? req.file.buffer.toString("utf8") : typeof req.body === "string" ? req.body : "";
        if (!content.trim()) {
          res.status(400).json({ error: "Send the export as multipart field 'file' or as a text/plain body" });
          return;
        }
        const summary = await ingestExport(
          content,
          { communityId: fields.data.communityId, defaultCity: fields.data.city, salt: deps.config.AUTHOR_HASH_SALT },
          deps,
        );
        log.info("ingest complete", { ...summary });
        res.status(201).json(summary);
      } catch (err) {
        next(err);
      }
    },
  );

  // Same Q&A logic as the WhatsApp bot, over HTTP. Useful for demos and testing.
  app.post("/ask", requireApiKey, express.json(), async (req, res, next) => {
    try {
      const body = askBody.safeParse(req.body);
      if (!body.success) {
        res.status(400).json({ error: "Body must be {\"question\": \"...\"}" });
        return;
      }
      res.json(await answerQuestion(body.data.question, deps));
    } catch (err) {
      next(err);
    }
  });

  app.get("/webhook", (req, res) => {
    if (!deps.config.whatsappEnabled || !deps.config.WHATSAPP_VERIFY_TOKEN) {
      res.status(503).send("WhatsApp not configured");
      return;
    }
    const result = verifyHandshake(req.query as Record<string, unknown>, deps.config.WHATSAPP_VERIFY_TOKEN);
    if (result.ok) res.status(200).type("text/plain").send(result.challenge);
    else res.sendStatus(403);
  });

  app.post(
    "/webhook",
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as RawRequest).rawBody = Buffer.from(buf);
      },
    }),
    async (req: RawRequest, res) => {
      if (!deps.config.whatsappEnabled || !deps.config.WHATSAPP_APP_SECRET || !deps.sender) {
        res.status(503).send("WhatsApp not configured");
        return;
      }
      if (!req.rawBody || !verifySignature(req.rawBody, req.header("x-hub-signature-256"), deps.config.WHATSAPP_APP_SECRET)) {
        log.warn("webhook signature rejected");
        res.sendStatus(401);
        return;
      }

      // We answer before returning 200. On Cloud Run, CPU is throttled after the
      // response is sent, so background work would stall. If Meta times out and
      // retries, claimWebhookMessage() stops a second answer.
      for (const msg of extractIncomingMessages(req.body)) {
        try {
          if (!(await deps.store.claimWebhookMessage(msg.id))) {
            log.info("duplicate webhook delivery ignored", { waMessageId: msg.id });
            continue;
          }
          const reply = msg.text
            ? (await answerQuestion(msg.text, deps)).text
            : "I can only read text messages for now. Try: \"Where can I get good coffee in Amsterdam?\"";
          await deps.sender.sendText(msg.from, reply, msg.id);
          log.info("answered whatsapp message", { from: maskPhone(msg.from), type: msg.type });
        } catch (err) {
          log.error("failed to handle whatsapp message", { waMessageId: msg.id, error: String(err) });
        }
      }
      // Always 200 for a valid signature: anything else makes Meta retry.
      res.sendStatus(200);
    },
  );

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if ((err as { code?: string }).code === "LIMIT_FILE_SIZE") {
      res.status(413).json({ error: "File too large (max 5 MB)" });
      return;
    }
    log.error("unhandled error", { error: String(err), stack: (err as Error)?.stack });
    res.status(500).json({ error: "Internal error" });
  });

  return app;
}
