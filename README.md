# WhatsApp Word-of-Mouth Bot

[![CI/CD](https://github.com/Dawoodikram482/Whatsapp-Word-Of-Mouth-Agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Dawoodikram482/Whatsapp-Word-Of-Mouth-Agent/actions/workflows/ci.yml)

Ask a WhatsApp number *"Where can I get good coffee in Amsterdam?"* and get an answer based on what people in local WhatsApp communities actually recommend, with how many people recommended each place.

```
☕ Top coffee in Amsterdam:
1. *Kade Koffie*: 8 people recommended it, 2 had a complaint. "great oat latte"
2. *Bean Theory*: 6 people recommended it, 2 had a complaint. "never disappoints"

Based on community conversations.
```

**Live demo:** [wom-bot-jzzcjhpvwq-ez.a.run.app](https://wom-bot-jzzcjhpvwq-ez.a.run.app/), the public rankings page. The WhatsApp bot runs on Meta's test number, which only reaches approved phone numbers ([see below](#trying-the-whatsapp-bot)).

> 📸 _Screenshot / GIF of the WhatsApp conversation goes here._

All data in this project is **synthetic**: three invented communities (~200 messages) about invented places.

---

## What it does

1. **Ingest:** upload a WhatsApp chat export (`.txt`) of a community.
2. **Extract:** Gemini (Vertex AI) reads the messages in batches and finds every brand or place mentioned, labelled as a *recommendation*, *complaint* or *neutral*, with a short reason, as schema-validated JSON.
3. **Rank:** mentions are aggregated per brand, category and city into a word-of-mouth score.
4. **Ask:** a WhatsApp bot answers questions from that ranking (asked in English or Dutch, answered in English), citing how many people recommended each place.

### Why chat exports instead of reading groups live

The WhatsApp Cloud API works with one-to-one chats to a business number. It can't read existing private community groups. Meta's newer Groups API only covers small groups (max 8 participants) that a verified business (Official Business Account) creates itself, which doesn't fit "read what a community of hundreds already says". So community data comes from exports (which an admin could share with consent), and the live bot handles questions one-to-one.

---

## Architecture

```
Flow 1: building the ranking
WhatsApp export (.txt)
  → POST /ingest → parser → anonymise names
  → Gemini extraction (30 messages per call, with context)
  → Firestore: messages, mentions, brands
  → ranking aggregator → GET /rankings (JSON + HTML page)

Flow 2: answering on WhatsApp
WhatsApp user → Meta Cloud API → POST /webhook
  → verify signature → skip duplicate deliveries → check daily limits
  → Gemini reads the intent (category, city)
  → top 3 picks from the ranking
  → fixed template filled from the database → reply via Graph API
```

| Piece | Technology | Why |
|---|---|---|
| Runtime | Node.js 22 + TypeScript | Type checking catches mistakes before runtime |
| Web framework | Express 5 | Widely used, well documented |
| Language model | Gemini (`gemini-3.1-flash-lite`) on Vertex AI via `@google/genai` | Fits Google Cloud; authenticates with the service account, so there's no API key to leak |
| Validation | zod | One schema is sent to Gemini as JSON Schema and used again to validate the reply |
| Storage | Firestore | Serverless, free tier is enough |
| Hosting | Cloud Run | HTTPS out of the box (required by Meta), scales to zero |
| Secrets | Secret Manager | Injected at runtime, never in code or Git |
| CI/CD | GitHub Actions + Workload Identity Federation | Tests on every push; deploys `main` without any stored key |
| Tests | Vitest | 74 tests, no network needed |

---

## Design decisions

- **One person, one vote.** Rankings count unique people, not messages, so one enthusiastic member can't push a place to the top. Each person's **latest** opinion counts.
- **Explainable score:**
  `score = (pos + 1) / (pos + neg + 2) × ln(1 + pos)`
  The first part is a smoothed share of positive opinions (so 1 of 1 doesn't beat 9 of 10). The second part rewards breadth with diminishing returns. A place nobody recommends scores 0. Every property is unit-tested.
- **Grounded answers.** The model only reads the question (category and city). The reply is a fixed template filled with names, counts and quoted reasons from the database, so a question can't make the bot name a place that isn't in the data. The bot only suggests places with more people for than against, and says so honestly when it has no data.
- **Batched extraction with context.** 30 messages per Gemini call, plus 5 earlier messages as read-only context, so replies like "+1, love that place" are linked to the right place. Mentions pointing at message IDs that don't exist (hallucinations) are dropped.
- **Closed category list** (coffee, restaurant, bakery, bar, groceries, fitness, shop, service, other), so the model can't split one category into "coffee", "cafés" and "koffie".
- **Idempotent.** Message and mention IDs are deterministic, so re-uploading an export overwrites instead of double counting. WhatsApp deliveries are deduplicated by message ID, because Meta retries webhooks.
- **Answer before acknowledging.** On Cloud Run, CPU is throttled once a response is sent, so the webhook answers first and then returns `200`. Deduplication makes Meta's retries harmless.

---

## Security and privacy

- **Synthetic data only.** All people and places are invented, so the demo never makes a real business look good or bad based on fake chats.
- **Anonymised by design.** Author names are replaced by a salted SHA-256 hash before storage. The model only ever sees aliases (`U1`, `U2`…). Phone numbers are masked in logs, and WhatsApp message IDs (which contain the sender's number) are hashed before they are logged or stored.
- **Webhook signature check.** Every incoming WhatsApp payload is verified against Meta's `X-Hub-Signature-256` HMAC over the raw body, compared in constant time.
- **Protected write endpoints.** `/ingest` and `/ask` need an API key (constant-time comparison), so strangers can't upload data or spend the model budget.
- **Least privilege.** The runtime service account has three roles (Firestore user, Vertex AI user, secret accessor). The CI deployer can only deploy this service, and only GitHub runs from this exact repository can use it.
- **No stored cloud keys.** GitHub Actions logs in to Google Cloud with short-lived OIDC tokens (Workload Identity Federation).
- **Daily limits.** Questions are cut to 500 characters and capped at 20 per sender and 300 in total per day (`MAX_QUESTIONS_PER_SENDER_PER_DAY`, `MAX_QUESTIONS_PER_DAY`). `/rankings` reuses its data for up to 5 minutes instead of reading Firestore on every request.
- **Cost ceiling.** Max 2 Cloud Run instances and a billing budget alert.

A real deployment would also need: explicit consent from community members, a privacy notice, data retention limits, per-person deletion, and a GDPR data protection impact assessment.

---

## API

| Method | Path | Auth | What |
|---|---|---|---|
| GET | `/` | none | HTML page showing the ranking with filters |
| GET | `/rankings?category=coffee&city=amsterdam&limit=20` | none | Ranking as JSON |
| POST | `/ingest?communityId=...&city=...` | `x-api-key` | Upload an export (multipart field `file`, or a `text/plain` body) |
| POST | `/ask` `{"question": "..."}` | `x-api-key` | The answer the bot would send, over HTTP |
| GET | `/webhook` | Meta verify token | Meta's verification handshake |
| POST | `/webhook` | `X-Hub-Signature-256` | Incoming WhatsApp messages; the bot replies |
| GET | `/health` | none | Health check |

Categories: `coffee, restaurant, bakery, bar, groceries, fitness, shop, service, other`.

---

## Run it locally (no cloud account needed)

Requires **Node.js 22 or newer** (`node -v`).

```bash
npm install
cp .env.example .env        # defaults: LLM_PROVIDER=mock, STORE=memory
openssl rand -hex 24        # run twice: paste into .env as API_KEY and AUTHOR_HASH_SALT (placeholders are refused)
npm test                    # 74 tests
npm run dev                 # http://localhost:8080
```

In a second terminal, load the synthetic communities and ask a question.

**macOS / Linux / Git Bash:**
```bash
API_KEY=<API_KEY from .env> npm run ingest:local
curl "localhost:8080/rankings?category=coffee&city=amsterdam"
```

**Windows PowerShell:**
```powershell
$env:API_KEY="<API_KEY from .env>"; npm run ingest:local
Invoke-RestMethod "http://localhost:8080/rankings?category=coffee&city=amsterdam"
```

`LLM_PROVIDER=mock` is an offline keyword matcher that only knows the fictional test places. It exists so the project runs anywhere and tests never call a paid API. It is **not** the real extraction. For that, set `LLM_PROVIDER=gemini` and `GOOGLE_CLOUD_PROJECT` in `.env`, and run `gcloud auth application-default login` once.

---

## Deploy to Google Cloud

The scripts are bash. On Windows, run them in [Cloud Shell](https://shell.cloud.google.com) (or Git Bash).

**One-time setup:**
```bash
export PROJECT_ID=<your-project-id> REGION=europe-west4 SERVICE=wom-bot
bash scripts/deploy.sh setup      # APIs, Firestore, least-privilege service account
bash scripts/deploy.sh secrets    # prompts for API key, salt and WhatsApp tokens → Secret Manager
WHATSAPP_PHONE_NUMBER_ID=<id> bash scripts/deploy.sh deploy
```

Then set `<service-url>/webhook` as the callback URL in the Meta app (Use cases → Connect on WhatsApp → Configuration), enter the same verify token, and subscribe to the `messages` field.

**Continuous deployment:**
```bash
PROJECT_ID=<id> GITHUB_REPO=<owner>/<repo> bash scripts/setup-cd.sh
```
Add the three printed values as GitHub repository **variables** (`GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA`). From then on, every push to `main` runs the tests, builds the image, deploys it and smoke-tests the live service. Pull requests only run tests. A pipeline deploy only swaps the image; environment variables and secrets keep their current values.

### Trying the WhatsApp bot

The bot runs on Meta's free **test number**, which can only message up to 5 phone numbers that have been added and verified. If you'd like to try it, send me your number and I'll add you. Going public needs a production number, Meta business verification and an approved display name. That's Meta configuration only; the code doesn't change.

---

## Tests

```bash
npm test
```

| File | Covers |
|---|---|
| `parser.test.ts` | Android and iOS formats, 12h/24h, AM/PM edge cases, day/month detection, multi-line messages, system lines, media, deleted messages, invisible Unicode, Windows line endings |
| `ranking.test.ts` | Score properties, unique-person counting, latest opinion wins, neutral handling, filters, spelling variants |
| `extraction.test.ts` | Batching and context, normalisation, hallucinated IDs dropped, schema violations rejected, no real names in prompts |
| `answer.test.ts` | Names, counts and quotes come from data, the model never writes the reply, long questions cut, no-data reply, net-negative places excluded |
| `webhook.test.ts` | Handshake, signatures (valid, wrong secret, tampered body, missing), duplicate delivery answered once, daily limits, no raw IDs or numbers logged or stored |
| `api.test.ts` | Auth, validation, full upload → rank → ask flow, idempotent re-upload, no names stored, rankings cache |
| `config.test.ts` | Start-up defaults, placeholder secrets refused |

---

## How I built it

I wrote the brief myself first: what the bot should do, the stack (matching a typical Node / Google Cloud / WhatsApp / LLM setup), a build order over four days, and what to leave out of scope. Then I worked through it with Claude as an AI pair programmer.

**Planning.** Before writing code, I had Claude review the plan. That caught two things that would have hurt later: Meta had launched a Groups API since I wrote the brief (so my README claim needed to be more precise), and Google's old Vertex AI Node SDK had been removed in favour of `@google/genai`. It also flagged design gaps: counting unique people instead of messages, normalising brand names, needing a city field, and not leaving `/ingest` without auth.

**Building.** The shared data model (`src/types.ts`) and the storage and model interfaces came first, so every other part had a fixed contract to build against. The code, tests and synthetic data were generated with Claude, and the tests caught a real parser bug along the way: iOS writes system lines ("X created group") as if the group itself sent them.

**Shipping it, which is where most of the learning happened.** Deploying to real infrastructure turned up problems no local test showed:

| Problem | Cause | Fix |
|---|---|---|
| Tests crashed on my laptop | Node 20; the toolchain needs Node 22 | Installed Node 22 |
| "Cannot find native binding" | `package-lock.json` generated on Linux lacked the Windows binary | Regenerated the lock file on Windows |
| Cloud Build 403 on first deploy | New projects no longer grant the default build account access to uploaded sources | Granted `roles/run.builder` |
| `/healthz` returned Google's 404 | Cloud Run reserves paths ending in `z` | Renamed to `/health` |
| Gemini 403 "requires an eligible paid billing account" | Free-trial billing can't use every model | Upgraded billing and switched to `gemini-3.1-flash-lite` via an env var, without rebuilding |
| One upload still failed intermittently | Leftover 403s while the billing change propagated | Re-ran safely, thanks to idempotent IDs |
| Strange failures after pasting IDs | Invisible Unicode characters copied from a chat app | Typed values by hand |
| CI deploy couldn't authenticate | Workload Identity setup and GitHub variables | Re-entered the variables cleanly |

Each of these is now either fixed in the code, documented above, or handled by the scripts.

---

## Trade-offs and next steps

**Shipped now / left for later:**

- **Exports instead of live groups** (see above). Next: consented opt-in flows, or the Groups API for groups a brand runs itself.
- **A simple scoring formula** instead of a learned model. Next: time decay (recent opinions weigh more), community weighting.
- **Name-based brand matching.** Next: fuzzy matching and an alias table ("Albert Heijn" = "AH" = "appie").
- **Rankings computed per request.** Fine for hundreds of mentions. Next: pre-aggregate on ingest.
- **Retries only on malformed model output.** Next: retry with backoff on temporary Gemini errors (403/429/5xx), so one failed batch doesn't fail a whole upload.
- **A single shared API key** for `/ingest` and `/ask`. Next: per-brand auth and multi-tenancy.
- **Daily question limits and a rankings cache, but no per-IP rate limiting.** Max instances cap the cost. Next: Cloud Armor or similar.
- **Test WhatsApp number** limited to 5 approved recipients. Next: production number and business verification.
- **No evaluation set.** Next: hand-label a few hundred messages to measure extraction precision and recall per prompt version.
- **No brand dashboard.** Next: rank over time and competitor comparison.

---

## Project layout

```
src/
  types.ts            shared data model (written first)
  config.ts           environment config, validated at start-up
  parser/             WhatsApp export parser
  extraction/         Gemini extraction prompt and schema
  ranking/            word-of-mouth scoring
  qa/                 intent detection and grounded answers
  whatsapp/           webhook verification, payload parsing, Graph API sender
  store/              Store interface, Firestore and in-memory implementations
  llm/                LlmClient interface, Gemini client, offline mock
  app.ts, server.ts   HTTP routes and wiring
public/               rankings page
scripts/              synthetic data, local ingest, deploy, CD setup
data/communities/     synthetic chat exports
tests/                Vitest
.github/workflows/    CI/CD
```
