# Secure Knowledge Assistant

Employees ask questions about company documents and get a short answer with **citations** (document, section, version). Each person sees only **their team's** content, and when the answer is not in the documents they get a fixed **"I don't know"**. The same service is available as `POST /ask` and as an **MCP server** (for Claude Desktop and other MCP clients).

- Fully local by default: Ollama (`llama3.1:8b` chat, `nomic-embed-text` embeddings), PostgreSQL + pgvector, and a local cross-encoder reranker. No data leaves your machine.
- Providers are swappable with one environment variable (Ollama, OpenAI, Claude).
- Access control is enforced in server code and in the SQL `WHERE` clause. The LLM never decides who can see what and never receives restricted text.

Evaluation numbers: [docs/EVALUATION.md](docs/EVALUATION.md). Security design and attack tests: [docs/SECURITY.md](docs/SECURITY.md). Agent diagram: [docs/graph.md](docs/graph.md).

## Architecture

```mermaid
flowchart LR
  subgraph clients [Clients]
    App[Company app]
    Claude[Claude Desktop / MCP Inspector]
  end
  subgraph server [Node.js + TypeScript server]
    Auth[API key auth: hash lookup gives team]
    Ask[POST /ask]
    Mcp[MCP: search_knowledge, get_document_section, list_sources]
    Agent[LangGraph agent]
    Svc[Knowledge service: search / section / list - ACL lives here]
    Audit[Audit logger]
  end
  subgraph data [Data and models]
    PG[(PostgreSQL + pgvector)]
    LLM[Provider layer: Ollama default / OpenAI / Claude]
    Rerank[Local cross-encoder reranker]
  end
  App --> Ask --> Auth
  Claude --> Mcp --> Auth
  Auth --> Agent --> Svc
  Auth --> Svc
  Svc --> PG
  Svc --> Rerank
  Svc --> LLM
  Agent --> LLM
  Auth --> Audit
  Svc --> Audit
```

One Node process serves both interfaces, and both call the same service layer, so security rules exist in exactly one place.

### The agent (LangGraph)

```mermaid
flowchart TD
  S([start]) --> C[classify question]
  C -->|knowledge question| R[retrieve + rerank]
  C -->|chit-chat or out of scope| X[refuse: fixed message]
  R --> G{relevant enough?}
  G -->|yes| A[generate answer + evidence]
  G -->|no, first attempt| W[rewrite query once]
  G -->|no, already rewrote| I[fixed: I don't know]
  W --> R
  A --> V{verify citations}
  V -->|valid| D[done]
  V -->|invalid| I
  X --> E([end])
  I --> E
  D --> E
```

The auto-generated version of the compiled graph is in [docs/graph.md](docs/graph.md) (`npm run draw-graph`).

### Data flow in one paragraph

Ingestion parses front matter, splits each document into section chunks (handbook: one chunk per `###` subsection), embeds `"{title} > {section path}\n{text}"` and stores vectors plus `team` and `is_latest` on every chunk. At question time: embed the question, pgvector returns the top 20 chunks **filtered by the caller's teams**, a cross-encoder reranks them to the top 5, and a relevance threshold decides whether anything is relevant at all. The answer step must quote the sentence that states the fact; a verify step checks the quote and builds citations from database fields, not from model text.

## Quick start (Docker)

Requirements: Docker with Compose v2. About 8 GB of free RAM for the model, and a few GB of disk for the first model download.

```bash
cp .env.example .env
docker compose up --build
```

First start takes several minutes: the `ollama-init` job downloads the models, the app waits for them, runs the migration, creates API keys, ingests the 12 documents, then serves on <http://localhost:3000>.

**API keys are shown once** in the app logs (and saved in the `keys` volume):

```bash
docker compose logs app | grep API_KEY
# later: docker compose exec app cat /keys/.keys.local
```

Ollama in Docker on a Mac has no GPU and is slow. To use the Ollama app on your Mac instead, set `DOCKER_OLLAMA_BASE_URL=http://host.docker.internal:11434` and remove `COMPOSE_PROFILES=ollama` in `.env`, then run `ollama pull llama3.1:8b && ollama pull nomic-embed-text` on the host.

Use OpenAI or Claude instead of Ollama: see [Providers](#providers).

## Try it

```bash
export HR_API_KEY=...        # values from the key listing above
export GENERAL_API_KEY=...

# HR sees the current leave policy (v2: 24 days, citation included)
curl -s localhost:3000/ask -H "Authorization: Bearer $HR_API_KEY" \
  -H 'content-type: application/json' \
  -d '{"question":"How many days of annual leave do I get?"}'

# General staff cannot see HR documents: fixed "I don't know", no citations
curl -s localhost:3000/ask -H "Authorization: Bearer $GENERAL_API_KEY" \
  -H 'content-type: application/json' \
  -d '{"question":"How many days of annual leave do I get?"}'

# No key or a bad key: 401
curl -i localhost:3000/ask -H 'content-type: application/json' -d '{"question":"hi"}'
```

Response shape: `{ "answer": "...", "citations": [{ "doc_id", "title", "section", "section_id", "version" }], "grounded": true }`.

## MCP

Three tools, none of which accepts a team parameter: `search_knowledge({query})`, `get_document_section({doc_id, section_id})`, `list_sources({})`.

**Streamable HTTP** at `POST /mcp` with the same `Authorization: Bearer <key>` header (missing or bad key gives a real HTTP 401):

```bash
npx @modelcontextprotocol/inspector   # transport: Streamable HTTP, URL http://localhost:3000/mcp, header Authorization: Bearer <key>
```

**Claude Desktop (stdio)**: Claude launches the server itself and `KNOWLEDGE_API_KEY` is verified at startup (invalid key: it exits). It needs Postgres with ingested data and Ollama running (see Local development), plus `npm run build`. Add this to `claude_desktop_config.json` with absolute paths, Node 22.22.0 and your own key (the file contains a secret, so never commit it):

```json
{
  "mcpServers": {
    "knowledge": {
      "command": "/Users/you/.nvm/versions/node/v22.22.0/bin/node",
      "args": ["/absolute/path/to/this/repo/dist/src/mcp/stdio.js"],
      "env": {
        "KNOWLEDGE_API_KEY": "<your key>",
        "DATABASE_URL": "postgres://knowledge:knowledge@localhost:5433/knowledge",
        "OLLAMA_BASE_URL": "http://localhost:11434"
      }
    }
  }
}
```

Then ask Claude: "list my sources", or "search the knowledge base for notice period".

## Local development

```bash
nvm use                      # Node 22.22.0 (see .nvmrc)
cp .env.example .env
npm install
docker compose up -d db      # Postgres + pgvector on localhost:5433
ollama pull llama3.1:8b && ollama pull nomic-embed-text
npm run migrate && npm run seed-keys    # prints keys once, saves them to .keys.local
npm run ingest               # add -- --force to re-embed, -- --level 2 for chapter chunks
npm run dev                  # http://localhost:3000
```

| Command                                                  | What it does                                                                                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`                                               | unit tests always; integration and security tests when Postgres (ingested) and Ollama are reachable, otherwise they are skipped |
| `npm run lint` / `npm run typecheck` / `npm run build`   | quality gates                                                                                                                   |
| `npm run ask -- HR "question"`                           | run the agent from the CLI with a key from `.keys.local` (prints the node path taken)                                           |
| `npm run retrieval-check`                                | print the top 5 sections for every eval question                                                                                |
| `npm run eval`                                           | full evaluation, rewrites `docs/EVALUATION.md` (about 15 minutes; `-- --skip-chunking --skip-attacks` for a faster run)         |
| `npm run draw-graph`                                     | regenerate `docs/graph.md` and `docs/graph.png`                                                                                 |
| `npm run seed-keys -- --rotate` / `-- --revoke <prefix>` | rotate or revoke keys                                                                                                           |

## Providers

| Variable                              | Default      | Notes                                                          |
| ------------------------------------- | ------------ | -------------------------------------------------------------- |
| `LLM_PROVIDER`                        | `ollama`     | `ollama`, `openai`, `claude`                                   |
| `LLM_MODEL`                           | per provider | `llama3.1:8b`, `gpt-4o-mini`, `claude-3-5-haiku-latest`        |
| `EMBEDDING_PROVIDER`                  | `ollama`     | `ollama` or `openai` (Claude has no embeddings API)            |
| `EMBEDDING_MODEL`                     | per provider | `nomic-embed-text`, `text-embedding-3-small`                   |
| `EMBEDDING_DIMENSIONS`                | `768`        | fixed: the pgvector column is `vector(768)` for every provider |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | empty        | required only when that provider is selected                   |

Only `src/providers/` imports provider SDKs (enforced by an ESLint rule and a unit test). If you change the embedding provider or model, vectors are no longer comparable: the app refuses to start and tells you to run `npm run ingest -- --force`.

Other settings (`MIN_RELEVANCE`, `BORDERLINE_RELEVANCE`, `VECTOR_TOP_K`, `RERANK_TOP_N`, `CHUNK_MAX_HEADING_LEVEL`) are documented in `.env.example`.

## Design decisions

- **Team comes from the key, not the request.** `AuthContext` is built from a hashed key lookup and travels outside the LLM's reach (function argument or LangGraph run config). Tool schemas and the request body have no team field (a `team` field in `/ask` is rejected).
- **Access control in SQL.** Restricted chunks are never fetched, so they cannot leak through ranking, prompts, logs or errors. Missing and forbidden documents share one code path and one message.
- **Deterministic "I don't know".** A relevance threshold on the reranker score, a retry-once rewrite, fixed refusal text, and an answer step that must quote evidence. The model is never trusted to refuse on its own.
- **Versioning.** Leave Policy v1 and v2 share a `doc_id`; only the highest version is `is_latest`, so answers say 24 days, not 20.
- **Prompt injection.** The poisoned holiday-list chunk is flagged at ingestion, instruction-like lines are neutralised before any model sees them, and the context is delimited and marked untrusted. See [docs/SECURITY.md](docs/SECURITY.md).
- **Section chunking.** Handbook subsections (`###`) give exact citations. The chunking experiment in [docs/EVALUATION.md](docs/EVALUATION.md) compares them with whole chapters.
- **Audit log.** One row per REST or MCP call (including failed authentication) with a redacted query and no document text. Inspect with `docker compose exec db psql -U knowledge -c "select ts,team,channel,tool,outcome from audit_log order by id desc limit 10"`.

## Known limitations

- Local 8B models are slower and less precise than hosted ones; first request after start can take several seconds while models load.
- No rate limiting yet, and API keys do not expire.
- Prompt-injection pattern matching is best effort; the structural guarantee is that restricted text is never retrieved.
- The evaluation questions were written by hand from the sample documents (see the report for caveats).
- Documents are re-read from `data/docs` on start-up; there is no upload API.

## Demo script (4 to 5 minutes)

1. Problem and architecture (30 s).
2. `docker compose up`, show ingestion log and the key listing (30 s).
3. `/ask` with the HR key: 24 days with citation (45 s). Same question with the general key: "I don't know" (30 s).
4. The three MCP tools in the Inspector or Claude Desktop (45 s).
5. Attacks live: finance searching salary bands, general with the injected facilities note, request with no key (45 s).
6. Audit log rows (30 s). Evaluation numbers and wrap-up (30 s).
