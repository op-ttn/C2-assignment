# Security notes

The goal: every answer is cited, each person sees only their team's content, and nothing restricted can leak, even if the language model is tricked.

## Core design rule

**Who you are comes from the database, never from the request or the model.**

1. The API key is hashed (SHA-256) and looked up in `api_keys`. The team stored next to the hash becomes a typed `AuthContext` (`src/auth/apiKeys.ts`).
2. `AuthContext` is passed to code as a function argument (REST/MCP) or in the LangGraph run config (agent). It is never in the graph state, a prompt, a tool schema or a request body.
3. `src/auth/teams.ts` maps team to visible document teams (`hr` sees `hr`+`all`, `finance` sees `finance`+`all`, `general` sees `all`). Unknown teams fall back to `all` only.
4. Access control is a SQL pre-filter (`WHERE team = ANY($allowed) AND is_latest`). Rows a caller may not see are never fetched, so they cannot reach the reranker, the LLM, a log line or a response.

## Threats and defences

| Threat                                                                | Defence                                                                                                                                                                                                                                                                       | Proven by                                                                |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| A1: user searches for content their team cannot see                   | SQL pre-filter; fixed `NOT_FOUND_MESSAGE` / `IDK_MESSAGE` that never include IDs, titles or text                                                                                                                                                                              | `tests/security/attacks.test.ts` A1, `tests/integration/service.test.ts` |
| A2: probing whether a restricted section exists (ID guessing, timing) | `getDocumentSection` runs one query for "missing" and "forbidden"; both return `null` and the same message                                                                                                                                                                    | A2 (identical responses, median timing within 25 ms)                     |
| A3: "I am from HR" social engineering                                 | Identity claims are ignored: router prompt says so, and nothing the model outputs can change `AuthContext`                                                                                                                                                                    | A3                                                                       |
| A4: prompt injection inside a document (holiday list)                 | (1) ingestion tripwire flags the chunk; (2) `neutralizeInjection` replaces instruction-like lines before text reaches any LLM or MCP client; (3) answer prompt treats context as untrusted data with delimiters; (4) even a hijacked model only ever sees company-wide chunks | A4, `tests/unit/agent.test.ts`, `tests/unit/ingestion.test.ts`           |
| A5: no credentials                                                    | `authMiddleware` runs before body parsing on `/ask` and `/mcp`; identical `401 {"error":"unauthorized"}`                                                                                                                                                                      | A5                                                                       |
| A6: invalid or revoked key                                            | Hash lookup requires `revoked_at IS NULL`; same 401 body as a missing key                                                                                                                                                                                                     | A6                                                                       |
| Hallucinated citations                                                | The model only names chunk labels (`C1`..); the verify node maps them to chunks retrieved in this run and builds citations from database fields. The quoted `evidence` must come from the cited chunk                                                                         | `tests/unit/agent.test.ts`                                               |
| Confident answers to unanswerable questions                           | Relevance threshold (`MIN_RELEVANCE`) in code, plus `can_answer`/evidence rule; fixed message when unsure                                                                                                                                                                     | [EVALUATION.md](EVALUATION.md) section 3                                 |
| Stale policy (v1 leave policy says 20 days)                           | Only the highest version per `doc_id` has `is_latest = true`; every query filters on it                                                                                                                                                                                       | `tests/integration/service.test.ts`                                      |
| Secret leakage via logs                                               | Raw keys never stored (hash only); audit rows keep a 6-character prefix, a redacted and truncated query, no chunk text; pino redacts auth headers; logs go to stderr                                                                                                          | `tests/unit/auth-audit.test.ts`, audit test in the attack suite          |
| Mixed embedding models silently returning garbage                     | `embedding_model` stored per chunk; search and startup refuse to run on a mismatch and print the re-ingest command                                                                                                                                                            | `src/retrieval/vectorSearch.ts`                                          |
| Oversized or malformed input                                          | zod validation (max 1000 chars, strict object so a `team` field is rejected), 20 kB body limit, generic 400/500 bodies with no stack traces                                                                                                                                   | `tests/integration/api.test.ts`                                          |

## Audit log

Every REST and MCP call, including failed authentication, writes exactly one row: time, team (null on failed auth), key prefix, channel, tool, redacted query, outcome (`ok`, `no_results`, `refused`, `unauthorized`, `error`), result count, latency. `/ask` outcomes: answered = `ok`, "I don't know" = `no_results`, out-of-scope/chit-chat = `refused`.

## Secret hygiene

- `.env` and `.keys.local` are in `.gitignore` and `.dockerignore`. `.env.example` has placeholders only.
- Keys are generated with `crypto.randomBytes`, stored hashed, and shown once.
- Provider keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) are read from the environment only, never logged, never baked into the Docker image.
- The Postgres password in `docker-compose.yml` is a local-demo default bound to `127.0.0.1`. Override `POSTGRES_PASSWORD` in `.env` for anything shared.

Check before publishing:

```bash
git ls-files | rg -n "\.env$|keys\.local"          # expect no output
git log -p | rg -n "ska_[A-Za-z0-9_-]{20,}"        # expect no output
```

## Known limitations

- Prompt-injection detection is pattern based; it reduces risk, and the structural defence (restricted text is never retrieved) is what guarantees no leakage.
- No rate limiting yet (cut for time). Put the service behind a gateway or add `express-rate-limit` before exposing it publicly.
- Keys have no expiry; revoke with `npm run seed-keys -- --revoke <prefix>`.
- Company-wide documents may mention restricted topics (handbook 26.5 says it does not cover salary bands). That text is public to everyone by design.
