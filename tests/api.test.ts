import { readFileSync } from "node:fs";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { MockLlmClient } from "../src/llm/mock.js";
import { brandIdFromName, hashAuthor } from "../src/normalize.js";
import { MemoryStore } from "../src/store/memory.js";
import { TEST_CONFIG } from "./helpers.js";

/**
 * End-to-end through the HTTP API, using the offline mock LLM and the
 * in-memory store: upload the synthetic exports, then read rankings and ask.
 */
const exportText = (name: string) => readFileSync(new URL(`../data/communities/${name}.txt`, import.meta.url), "utf8");

function setup() {
  const store = new MemoryStore();
  const app = createApp({ config: { ...TEST_CONFIG, whatsappEnabled: false }, llm: new MockLlmClient(), store });
  return { app, store };
}

const KEY = TEST_CONFIG.API_KEY;

describe("API", () => {
  it("requires the API key for /ingest", async () => {
    const { app } = setup();
    const res = await request(app).post("/ingest?communityId=test").set("Content-Type", "text/plain").send("x");
    expect(res.status).toBe(401);
  });

  it("validates the communityId", async () => {
    const { app } = setup();
    const res = await request(app)
      .post("/ingest?communityId=Bad Id!")
      .set("x-api-key", KEY)
      .set("Content-Type", "text/plain")
      .send("09/12/2026, 14:03 - A: hi");
    expect(res.status).toBe(400);
  });

  it("ingests an export as a file upload and ranks it", async () => {
    const { app } = setup();
    const up = await request(app)
      .post("/ingest")
      .set("x-api-key", KEY)
      .field("communityId", "amsterdam-oost-neighbours")
      .field("city", "Amsterdam")
      .attach("file", Buffer.from(exportText("amsterdam-oost-neighbours")), "chat.txt");
    expect(up.status).toBe(201);
    expect(up.body.messagesAnalysed).toBeGreaterThan(60);
    expect(up.body.mentionsFound).toBeGreaterThan(20);

    const res = await request(app).get("/rankings").query({ category: "coffee", city: "amsterdam" });
    expect(res.status).toBe(200);
    expect(res.body.rankings.length).toBeGreaterThan(1);
    const scores = res.body.rankings.map((r: { score: number }) => r.score);
    expect(scores).toEqual([...scores].sort((a: number, b: number) => b - a));
  });

  it("doesn't double count when the same export is uploaded twice", async () => {
    const { app, store } = setup();
    const send = () =>
      request(app)
        .post("/ingest?communityId=rotterdam-foodies&city=Rotterdam")
        .set("x-api-key", KEY)
        .set("Content-Type", "text/plain")
        .send(exportText("rotterdam-foodies"));
    await send();
    const after1 = store.mentions.size;
    await send();
    expect(store.mentions.size).toBe(after1);
  });

  it("stores hashed authors, never names", async () => {
    const { app, store } = setup();
    await request(app)
      .post("/ingest?communityId=utrecht-expats")
      .set("x-api-key", KEY)
      .set("Content-Type", "text/plain")
      .send(exportText("utrecht-expats"));
    const stored = JSON.stringify([...store.messages.values(), ...store.mentions.values()]);
    for (const name of ["Carlos", "Mia", "Hiroshi"]) {
      expect(stored).not.toContain(`"${name}"`);
    }
    expect(hashAuthor("Carlos", TEST_CONFIG.AUTHOR_HASH_SALT)).toMatch(/^[a-f0-9]{16}$/);
  });

  it("rejects an unknown category on /rankings", async () => {
    const { app } = setup();
    const res = await request(app).get("/rankings?category=spaceships");
    expect(res.status).toBe(400);
  });

  it("answers a question over /ask from ingested data", async () => {
    const { app } = setup();
    await request(app)
      .post("/ingest?communityId=amsterdam-oost-neighbours&city=Amsterdam")
      .set("x-api-key", KEY)
      .set("Content-Type", "text/plain")
      .send(exportText("amsterdam-oost-neighbours"));
    const res = await request(app).post("/ask").set("x-api-key", KEY).send({ question: "Where can I get good coffee in Amsterdam?" });
    expect(res.status).toBe(200);
    expect(res.body.picks.length).toBeGreaterThan(0);
    expect(res.body.text).toMatch(/1\. \*.+\*: \d+ (person|people) recommended it/);
  });

  it("limits /ask to the daily total", async () => {
    const config = { ...TEST_CONFIG, whatsappEnabled: false, MAX_QUESTIONS_PER_DAY: 1 };
    const app = createApp({ config, llm: new MockLlmClient(), store: new MemoryStore() });
    const ask = () => request(app).post("/ask").set("x-api-key", KEY).send({ question: "coffee?" });
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(429);
  });

  it("reads the store once for repeated /rankings calls, and again after an ingest", async () => {
    const { app, store } = setup();
    const list = vi.spyOn(store, "listMentions");
    for (const city of ["amsterdam", "x1", "x2"]) await request(app).get("/rankings").query({ city });
    expect(list).toHaveBeenCalledTimes(1);
    await request(app)
      .post("/ingest?communityId=amsterdam-oost-neighbours&city=Amsterdam")
      .set("x-api-key", KEY)
      .set("Content-Type", "text/plain")
      .send(exportText("amsterdam-oost-neighbours"));
    const res = await request(app).get("/rankings");
    expect(res.body.count).toBeGreaterThan(0);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("serves a health check", async () => {
    const { app } = setup();
    const res = await request(app).get("/health");
    expect(res.body).toEqual({ ok: true, llm: "mock", whatsapp: false });
  });
});

describe("brandIdFromName", () => {
  it.each([
    ["Bean Theory", "bean-theory"],
    ["Café de Klok!", "cafe-de-klok"],
    ["Crumb & Co", "crumb-and-co"],
    ["Bean Theory B.V.", "bean-theory"],
    ["  ", ""],
  ])("%s -> %s", (input, expected) => {
    expect(brandIdFromName(input)).toBe(expected);
  });
});
