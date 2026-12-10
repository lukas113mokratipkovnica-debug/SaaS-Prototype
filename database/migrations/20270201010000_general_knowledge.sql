-- migrate:up
-- The Knowledge, general layer (FI-0089): explanatory texts shared by every workspace (for
-- example how arithmetic or percentages work). Platform reference data like app.vocabulary_words:
-- no workspace column, no RLS; only the migration role writes it through the reviewed importer
-- (scripts/vocabulary-import.mjs). Business knowledge never enters this table.

CREATE TABLE app.general_knowledge (
  source_id text NOT NULL REFERENCES app.vocabulary_sources (id),
  seq integer NOT NULL CHECK (seq BETWEEN 1 AND 100000),
  topic text NOT NULL CHECK (length(topic) BETWEEN 1 AND 200 AND topic !~ '[[:cntrl:]]'),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 16000),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  search tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', topic), 'A') || setweight(to_tsvector('english', body), 'B')
  ) STORED,
  PRIMARY KEY (source_id, seq)
);
-- The same text is stored once, whatever source brings it.
CREATE UNIQUE INDEX general_knowledge_once_idx ON app.general_knowledge (content_sha256);
CREATE INDEX general_knowledge_search_idx ON app.general_knowledge USING gin (search);

-- The runtime sees texts from verified sources only.
CREATE VIEW app.general_knowledge_verified AS
  SELECT k.source_id, k.seq, k.topic, k.body, k.content_sha256, k.search
    FROM app.general_knowledge k
    JOIN app.vocabulary_sources s ON s.id = k.source_id
   WHERE s.license_verified;

GRANT SELECT ON app.general_knowledge_verified TO app_runtime, app_worker;

-- migrate:down
DROP VIEW app.general_knowledge_verified;
DROP TABLE app.general_knowledge;
