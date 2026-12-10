import { createHmac } from "node:crypto";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { MemoryStore } from "../src/store/memory.js";
import { extractIncomingMessages } from "../src/whatsapp/payload.js";
import type { MessageSender } from "../src/whatsapp/sender.js";
import { verifyHandshake, verifySignature } from "../src/whatsapp/verify.js";
import { FakeLlm, TEST_CONFIG } from "./helpers.js";

const sign = (body: string, secret = TEST_CONFIG.WHATSAPP_APP_SECRET) =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

function payload(id: string, text: string | null, type = "text") {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA_ID",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: "PHONE_ID" },
              messages: [{ id, from: "31612345678", type, ...(text ? { text: { body: text } } : {}) }],
            },
          },
        ],
      },
    ],
  };
}

class CapturingSender implements MessageSender {
  sent: { to: string; body: string; replyTo?: string }[] = [];
  async sendText(to: string, body: string, replyTo?: string) {
    this.sent.push({ to, body, replyTo });
  }
}

function setup(limits: Partial<typeof TEST_CONFIG> = {}) {
  const sender = new CapturingSender();
  const llm = new FakeLlm({ intent: { isRecommendationQuestion: false, category: null, city: null } });
  const store = new MemoryStore();
  const app = createApp({ config: { ...TEST_CONFIG, ...limits }, llm, store, sender });
  const deliver = (id: string, from?: string) => {
    const body = JSON.stringify(payload(id, "hello")).replace("31612345678", from ?? "31612345678");
    return request(app).post("/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(body)).send(body);
  };
  return { app, sender, llm, store, deliver };
}

describe("verifyHandshake", () => {
  it("echoes the challenge when the token matches", () => {
    expect(
      verifyHandshake({ "hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "123" }, "verify-me"),
    ).toEqual({ ok: true, challenge: "123" });
  });

  it("rejects a wrong token or mode", () => {
    expect(verifyHandshake({ "hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "1" }, "verify-me").ok).toBe(false);
    expect(verifyHandshake({ "hub.mode": "other", "hub.verify_token": "verify-me", "hub.challenge": "1" }, "verify-me").ok).toBe(false);
  });
});

describe("verifySignature", () => {
  const body = Buffer.from('{"a":1}');
  it("accepts a correct signature", () => {
    expect(verifySignature(body, sign('{"a":1}'), "app-secret")).toBe(true);
  });
  it("rejects a wrong secret, a tampered body or a missing header", () => {
    expect(verifySignature(body, sign('{"a":1}', "other"), "app-secret")).toBe(false);
    expect(verifySignature(Buffer.from('{"a":2}'), sign('{"a":1}'), "app-secret")).toBe(false);
    expect(verifySignature(body, undefined, "app-secret")).toBe(false);
    expect(verifySignature(body, "md5=abc", "app-secret")).toBe(false);
  });
});

describe("extractIncomingMessages", () => {
  it("reads text messages and ignores status updates", () => {
    expect(extractIncomingMessages(payload("wamid.1", "hi"))).toEqual([
      { id: "wamid.1", from: "31612345678", type: "text", text: "hi" },
    ]);
    const statusOnly = { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { statuses: [{}] } }] }] };
    expect(extractIncomingMessages(statusOnly)).toEqual([]);
    expect(extractIncomingMessages({ object: "page" })).toEqual([]);
  });
});

describe("GET /webhook", () => {
  it("completes Meta's verification handshake", async () => {
    const { app } = setup();
    const res = await request(app)
      .get("/webhook")
      .query({ "hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "42" });
    expect(res.status).toBe(200);
    expect(res.text).toBe("42");
  });

  it("returns 403 for a wrong token", async () => {
    const { app } = setup();
    const res = await request(app).get("/webhook").query({ "hub.mode": "subscribe", "hub.verify_token": "x", "hub.challenge": "42" });
    expect(res.status).toBe(403);
  });
});

describe("POST /webhook", () => {
  it("rejects an unsigned payload", async () => {
    const { app, sender } = setup();
    const res = await request(app).post("/webhook").send(payload("wamid.1", "hi"));
    expect(res.status).toBe(401);
    expect(sender.sent).toHaveLength(0);
  });

  it("answers a signed message, as a reply to it", async () => {
    const { app, sender } = setup();
    const body = JSON.stringify(payload("wamid.1", "hello"));
    const res = await request(app)
      .post("/webhook")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", sign(body))
      .send(body);
    expect(res.status).toBe(200);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]).toMatchObject({ to: "31612345678", replyTo: "wamid.1" });
  });

  it("answers only once when Meta delivers the same message twice", async () => {
    const { app, sender } = setup();
    const body = JSON.stringify(payload("wamid.dup", "hello"));
    for (let i = 0; i < 2; i++) {
      await request(app).post("/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(body)).send(body);
    }
    expect(sender.sent).toHaveLength(1);
  });

  it("tells the user it only reads text when they send an image", async () => {
    const { app, sender } = setup();
    const body = JSON.stringify(payload("wamid.img", null, "image"));
    await request(app).post("/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(body)).send(body);
    expect(sender.sent[0]?.body).toMatch(/only read text/);
  });

  it("stops calling the model once a sender passes the daily limit, and says so once", async () => {
    const { sender, llm, deliver } = setup({ MAX_QUESTIONS_PER_SENDER_PER_DAY: 2 });
    for (let i = 0; i < 5; i++) await deliver(`wamid.${i}`);
    expect(llm.calls).toHaveLength(2);
    expect(sender.sent).toHaveLength(3);
    expect(sender.sent[2]?.body).toMatch(/today's question limit/);
    await deliver("wamid.other", "31687654321"); // other people are unaffected
    expect(llm.calls).toHaveLength(3);
  });

  it("stops calling the model once the daily total is reached", async () => {
    const { sender, llm, deliver } = setup({ MAX_QUESTIONS_PER_DAY: 1 });
    await deliver("wamid.1", "31611111111");
    await deliver("wamid.2", "31622222222");
    expect(llm.calls).toHaveLength(1);
    expect(sender.sent[1]?.body).toMatch(/try again tomorrow/);
  });

  it("never stores or logs the raw message ID or phone number", async () => {
    const { store, sender, deliver } = setup();
    const claim = vi.spyOn(store, "claimWebhookMessage");
    const usage = vi.spyOn(store, "incrementUsage");
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    sender.sendText = () => Promise.reject(new Error("send failed"));
    await deliver("wamid.secret");
    const logged = JSON.stringify(stderr.mock.calls);
    stderr.mockRestore();
    expect(logged).toContain("send failed");
    expect(logged + JSON.stringify([claim.mock.calls, usage.mock.calls])).not.toMatch(/wamid|31612345678/);
  });
});
