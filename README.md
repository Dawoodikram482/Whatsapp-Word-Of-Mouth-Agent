# WhatsApp word-of-mouth bot

Ask a WhatsApp number *"Where can I get good coffee in Amsterdam?"* and get an answer based on what people in local WhatsApp communities actually recommend, with how many people recommended each place.

- **Ingest:** upload a WhatsApp chat export (.txt) of a community.
- **Extract:** Gemini (Vertex AI) finds every brand or place mentioned and labels it as a recommendation, complaint or neutral, with a short reason, as validated JSON.
- **Rank:** mentions are aggregated per brand, category and city into a word-of-mouth score.
- **Ask:** a WhatsApp bot answers questions from that ranking, citing people counts.

> 📸 _Screenshot / GIF of the WhatsApp conversation goes here._

All data in this repo is **synthetic**: three invented communities (~200 messages) about invented places.

## Architecture

```
WhatsApp export (.txt) ─► POST /ingest ─► parser ─► anonymise ─► LLM extraction (batched) ─► Firestore (messages, mentions, brands)
                                                                                                   │
                                                                                     ranking aggregator ─► GET /rankings (JSON + tiny HTML page)
                                                                                                   │
WhatsApp user ─► Cloud API webhook ─► POST /webhook ─► verify signature ─► dedupe ─► intent (LLM) ─► top picks ─► wording (LLM) ─► reply via Graph API
```

**Why exports and not live groups?** The WhatsApp Cloud API works with one-to-one chats to a business number. It can't read existing private community groups. Meta's newer Groups API only covers small groups (max 8 people) that a verified business (Official Business Account) creates itself. So community data comes from exports, and the live bot handles the questions.

Stack: Node 22 + TypeScript, Express 5, Gemini on Vertex AI via `@google/genai` with structured JSON output, Firestore, Cloud Run, Secret Manager, Vitest, GitHub Actions.

## Endpoints

| Method | Path | Auth | What |
|---|---|---|---|
| GET | `/` | none | Small HTML page showing the ranking |
| GET | `/rankings?category=coffee&city=amsterdam&limit=20` | none | Ranking as JSON |
| POST | `/ingest?communityId=...&city=...` | `x-api-key` | Upload an export (multipart field `file`, or `text/plain` body) |
| POST | `/ask` `{"question": "..."}` | `x-api-key` | Same answer the bot would send, over HTTP |
| GET | `/webhook` | Meta verify token | Meta's verification handshake |
| POST | `/webhook` | `X-Hub-Signature-256` | Incoming WhatsApp messages; the bot replies |
| GET | `/healthz` | none | Health check |

Categories: `coffee, restaurant, bakery, bar, groceries, fitness, shop, service, other`.

## Run it locally (no cloud account needed)

```bash
npm install
cp .env.example .env          # defaults: LLM_PROVIDER=mock, STORE=memory
npm run dev                   # http://localhost:8080
# in a second terminal (use the API_KEY from .env):
API_KEY=change-me-to-a-long-random-string npm run ingest:local
curl "localhost:8080/rankings?category=coffee&city=amsterdam"
curl -X POST localhost:8080/ask -H "x-api-key: change-me-to-a-long-random-string" \
  -H "content-type: application/json" -d '{"question":"Where can I get good coffee in Amsterdam?"}'
```

`LLM_PROVIDER=mock` is an offline keyword matcher that only knows the fictional test places. It exists so the project runs anywhere and CI never calls a paid API. For real extraction, use Gemini:

```bash
gcloud auth application-default login
# in .env: LLM_PROVIDER=gemini, GOOGLE_CLOUD_PROJECT=<your project>
```

## Deploy to Cloud Run

```bash
export PROJECT_ID=<your-project> REGION=europe-west4
./scripts/deploy.sh setup      # APIs, Firestore, least-privilege service account
./scripts/deploy.sh secrets    # API key, salt and WhatsApp tokens into Secret Manager
WHATSAPP_PHONE_NUMBER_ID=<id> ./scripts/deploy.sh deploy
```

Then set `<service-url>/webhook` as the callback URL in the Meta app (WhatsApp → Configuration) and subscribe to the `messages` field.

## Tests

```bash
npm test        # 64 tests, no network
```

Covered: the export parser (Android/iOS, 12h/24h, day/month order, multi-line, system lines, media, invisible Unicode), ranking rules, LLM extraction with a mocked model (batching, schema validation, hallucinated IDs dropped, anonymised prompts), answer grounding, webhook verification and signatures, duplicate deliveries, and the HTTP API end to end. CI runs typecheck, tests, build and a Docker build on every push.

## How I built it

_TODO: write this in your own words, describing what you actually did. Points worth covering: the brief and architecture you set, how you used Claude Code, what you reviewed and changed, and what you learned about Node._

## Design decisions

- **One person, one vote.** Rankings count unique people, not messages, and use each person's latest opinion.
- **Score** = `(pos + 1) / (pos + neg + 2) × ln(1 + pos)`: a smoothed share of positive opinions times a breadth bonus. Simple, explainable and unit-tested.
- **Grounded answers.** The model only writes the intro and short notes. Place names and counts come from the database, and notes about places not in the ranking are dropped.
- **Batched extraction.** 30 messages per call, plus 5 earlier messages as context, so replies like "+1, love that place" are understood.
- **Idempotent.** Message and mention IDs are deterministic, so re-uploading an export doesn't double count. Webhook deliveries are deduplicated by WhatsApp message ID.

## Trade-offs and next steps

- Exports instead of live groups (see above). Next: consented opt-in flows, or the Groups API for groups the brand runs.
- A simple scoring formula instead of a learned model. Next: time decay, community-level weighting.
- Brand matching is name-based. Next: fuzzy matching and a brand alias table.
- Rankings are computed per request. Next: pre-aggregate into a `rankings` collection when volume grows.
- `/ingest` uses a single shared API key. Next: per-brand auth and multi-tenancy.
- No dashboard login. Next: a brand-facing dashboard.

## Privacy

Test data only. Author names are hashed (salted SHA-256) before storage, and the model only sees aliases (U1, U2…). Phone numbers are masked in logs. A real setup would also need: explicit consent from community members, a privacy notice, data retention limits, a deletion path per person, and a DPIA under GDPR.

## Project layout

```
src/
  types.ts            shared data model (written first)
  parser/             WhatsApp export parser
  extraction/         LLM extraction prompt + schema
  ranking/            word-of-mouth scoring
  qa/                 intent + grounded answers
  whatsapp/           webhook verification, payload parsing, Graph API sender
  store/              Store interface, Firestore and in-memory implementations
  llm/                LlmClient interface, Gemini client, offline mock
  app.ts, server.ts   HTTP routes and wiring
scripts/              synthetic data generator, local ingest, Cloud Run deploy
data/communities/     synthetic exports
tests/                Vitest
```
