# Notes for Claude Code agents working in this repo

Read this before changing anything.

## What this is
A WhatsApp word-of-mouth bot: WhatsApp chat exports are parsed, an LLM extracts brand mentions with sentiment, mentions are ranked per brand/category/city, and a WhatsApp bot answers "where can I get good X in Y?" from that ranking.

## Contracts (don't change casually)
- `src/types.ts` holds the shared data model. Every module depends on it. Changing it means updating parser, extraction, ranking, store and tests in the same change.
- `src/llm/client.ts` (`LlmClient`) is the only way to call a model. Never import `@google/genai` outside `src/llm/gemini.ts`.
- `src/store/store.ts` (`Store`) is the only way to touch storage. Never import Firestore outside `src/store/firestore.ts`.

## Rules
- TypeScript, ESM, Node 22. Imports use `.js` extensions (NodeNext resolution).
- Use `@google/genai` for Gemini. NOT `@google-cloud/vertexai` (its generative AI module was removed in June 2026).
- Every LLM reply is validated with zod. Model output is never trusted as-is.
- Names, counts and brand IDs in bot answers come from our data, never from model text.
- No real chat data, ever. Test data is synthetic and uses the fictional places in `src/llm/mockPlaces.ts`.
- Author names are hashed before storage and replaced by aliases (U1, U2) before going to the model.
- Tests must not call real APIs. Use `FakeLlm` (tests/helpers.ts) or `MockLlmClient`, and `MemoryStore`.

## Before you say you're done
```
npm run typecheck && npm test
```

## Suggested split for parallel agents (one git worktree each)
- Agent A: `src/parser/`, `src/extraction/`, `src/ingest.ts` and their tests.
- Agent B: `src/whatsapp/`, `src/app.ts` webhook routes, `scripts/deploy.sh`.
- Agent C: tests only: read the code, add edge cases, report bugs instead of fixing them.
