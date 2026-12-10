import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import type { LlmClient } from "./llm/client.js";
import { GeminiClient } from "./llm/gemini.js";
import { MockLlmClient } from "./llm/mock.js";
import { log } from "./log.js";
import { FirestoreStore } from "./store/firestore.js";
import { MemoryStore } from "./store/memory.js";
import type { Store } from "./store/store.js";
import { GraphApiSender } from "./whatsapp/sender.js";

/** Composition root: the only place that picks concrete implementations. */
const config = loadConfig();

const llm: LlmClient =
  config.LLM_PROVIDER === "gemini"
    ? new GeminiClient(config.GOOGLE_CLOUD_PROJECT as string, config.GOOGLE_CLOUD_LOCATION, config.GEMINI_MODEL)
    : new MockLlmClient();

const store: Store =
  config.STORE === "firestore" ? new FirestoreStore(config.GOOGLE_CLOUD_PROJECT, config.FIRESTORE_DATABASE_ID) : new MemoryStore();

const sender = config.whatsappEnabled
  ? new GraphApiSender(config.WHATSAPP_ACCESS_TOKEN as string, config.WHATSAPP_PHONE_NUMBER_ID as string, config.GRAPH_API_VERSION)
  : undefined;

const app = createApp({ config, llm, store, sender });

app.listen(config.PORT, () => {
  log.info("server started", {
    port: config.PORT,
    llm: llm.name,
    store: config.STORE,
    whatsapp: config.whatsappEnabled,
  });
});
