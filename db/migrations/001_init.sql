-- Secure Knowledge Assistant schema. Safe to run repeatedly.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS api_keys (
  id          SERIAL PRIMARY KEY,
  key_hash    TEXT NOT NULL UNIQUE,            -- SHA-256 of the raw key; raw keys are never stored
  key_prefix  TEXT NOT NULL,                   -- first 6 chars, only for logs
  team        TEXT NOT NULL CHECK (team IN ('hr', 'finance', 'general')),
  label       TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS documents (
  doc_id        TEXT NOT NULL,
  version       TEXT NOT NULL,
  title         TEXT NOT NULL,
  team          TEXT NOT NULL CHECK (team IN ('hr', 'finance', 'all')),
  doc_date      DATE NOT NULL,
  status        TEXT NOT NULL,
  is_latest     BOOLEAN NOT NULL DEFAULT FALSE,
  source_path   TEXT NOT NULL,
  content_hash  TEXT NOT NULL,
  PRIMARY KEY (doc_id, version)
);

CREATE TABLE IF NOT EXISTS chunks (
  id               BIGSERIAL PRIMARY KEY,
  doc_id           TEXT NOT NULL,
  version          TEXT NOT NULL,
  section_id       TEXT NOT NULL,
  section_title    TEXT NOT NULL,
  section_path     TEXT NOT NULL,
  heading_level    SMALLINT NOT NULL,
  ordinal          INTEGER NOT NULL,
  content          TEXT NOT NULL,
  team             TEXT NOT NULL CHECK (team IN ('hr', 'finance', 'all')),
  doc_date         DATE NOT NULL,
  is_latest        BOOLEAN NOT NULL DEFAULT FALSE,
  flagged          BOOLEAN NOT NULL DEFAULT FALSE,   -- injection tripwire (flag only, never deleted)
  embedding_model  TEXT NOT NULL,
  embedding        vector(768) NOT NULL,
  FOREIGN KEY (doc_id, version) REFERENCES documents (doc_id, version) ON DELETE CASCADE,
  UNIQUE (doc_id, version, section_id)
);

CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw
  ON chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS chunks_team_latest ON chunks (team, is_latest);

CREATE TABLE IF NOT EXISTS audit_log (
  id            BIGSERIAL PRIMARY KEY,
  ts            TIMESTAMPTZ NOT NULL DEFAULT now(),
  team          TEXT,                              -- NULL when authentication failed
  key_prefix    TEXT,
  channel       TEXT NOT NULL CHECK (channel IN ('rest', 'mcp')),
  tool          TEXT NOT NULL,
  query         TEXT,                              -- redacted + truncated, never chunk text
  outcome       TEXT NOT NULL CHECK (outcome IN ('ok', 'no_results', 'refused', 'unauthorized', 'error')),
  result_count  INTEGER NOT NULL DEFAULT 0,
  latency_ms    INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS audit_log_ts ON audit_log (ts);
