import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import type { Config } from "./config.js";
import { ingestExport } from "./ingest.js";
import type { LlmClient } from "./llm/client.js";
import { log, maskPhone } from "./log.js";
import { hashIdentifier } from "./normalize.js";
import { answerQuestion, MAX_QUESTION_LENGTH } from "./qa/answer.js";
import { rankMentions } from "./ranking/rank.js";
import type { Store } from "./store/store.js";
import { CATEGORIES, type Mention } from "./types.js";
import { extractIncomingMessages } from "./whatsapp/payload.js";
import type { MessageSender } from "./whatsapp/sender.js";
import { safeEqual, verifyHandshake, verifySignature } from "./whatsapp/verify.js";

export interface AppDeps {
  config: Pick<
    Config,
    | "API_KEY"
    | "AUTHOR_HASH_SALT"
    | "WHATSAPP_VERIFY_TOKEN"
    | "WHATSAPP_APP_SECRET"
    | "whatsappEnabled"
    | "MAX_QUESTIONS_PER_SENDER_PER_DAY"
    | "MAX_QUESTIONS_PER_DAY"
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

const askBody = z.object({ question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH) });

/** How long /rankings may reuse the mentions it read. */
const RANKINGS_CACHE_MS = 5 * 60 * 1000;

const BUSY_TEXT = "I've answered as many questions as I can today. Please try again tomorrow!";
const SENDER_LIMIT_TEXT = "You've reached today's question limit. Please try again tomorrow!";

export function createApp(deps: AppDeps) {
  const app = express();
  app.disable("x-powered-by");

  // /rankings is public, so it must not read the database on every request.
  // All mentions are cached as one entry: caching per filter would let a caller
  // force a read each time by inventing new cities.
  let cached: { at: number; mentions: Promise<Mention[]> } | undefined;
  const cachedMentions = (): Promise<Mention[]> => {
    if (cached && Date.now() - cached.at < RANKINGS_CACHE_MS) return cached.mentions;
    const entry = { at: Date.now(), mentions: deps.store.listMentions() };
    cached = entry;
    entry.mentions.catch(() => {
      if (cached === entry) cached = undefined; // don't keep serving a failed read
    });
    return entry.mentions;
  };

  // Counters live in the store, so the limits hold across instances and restarts.
  const countToday = (scope: string) => deps.store.incrementUsage(`${new Date().toISOString().slice(0, 10)}:${scope}`);
  const withinDailyTotal = async () => (await countToday("questions")) <= deps.config.MAX_QUESTIONS_PER_DAY;

  const requireApiKey = (req: Request, res: Response, next: NextFunction) => {
    const key = req.header("x-api-key");
    if (!key || !safeEqual(key, deps.config.API_KEY)) {
      res.status(401).json({ error: "Missing or invalid x-api-key header" });
      return;
    }
    next();
  };

  app.get("/health", (_req, res) => {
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
      const rankings = rankMentions(await cachedMentions(), { category, city, limit });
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
        cached = undefined; // show the new data straight away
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
      if (!(await withinDailyTotal())) {
        res.status(429).json({ error: "Daily question limit reached" });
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
        const eventId = hashIdentifier(msg.id, deps.config.AUTHOR_HASH_SALT);
        try {
          if (!(await deps.store.claimWebhookMessage(eventId))) {
            log.info("duplicate webhook delivery ignored", { eventId });
            continue;
          }
          const fromSender = await countToday(hashIdentifier(msg.from, deps.config.AUTHOR_HASH_SALT));
          const senderLimit = deps.config.MAX_QUESTIONS_PER_SENDER_PER_DAY;
          if (fromSender > senderLimit) {
            log.warn("sender over daily limit", { from: maskPhone(msg.from) });
            // Say so once, then stay silent.
            if (fromSender === senderLimit + 1) await deps.sender.sendText(msg.from, SENDER_LIMIT_TEXT, msg.id);
            continue;
          }
          const reply = msg.text
            ? (await withinDailyTotal())
              ? (await answerQuestion(msg.text, deps)).text
              : BUSY_TEXT
            : "I can only read text messages for now. Try: \"Where can I get good coffee in Amsterdam?\"";
          await deps.sender.sendText(msg.from, reply, msg.id);
          log.info("answered whatsapp message", { from: maskPhone(msg.from), type: msg.type });
        } catch (err) {
          log.error("failed to handle whatsapp message", { eventId, error: String(err) });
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
