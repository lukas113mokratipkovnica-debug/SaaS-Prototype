-- migrate:up
-- Platform vocabulary (FI-0073, knowledge bot collection phase): English words shared by every
-- workspace, used for spelling correction, search normalization and, later, definitions.
-- Platform reference data, not tenant data: no workspace column and no RLS, like app.roles.
-- Workspaces read it; only the migration role writes it, through the reviewed importer
-- (scripts/vocabulary-import.mjs), which checks each source file against its manifest digest.

CREATE TABLE app.vocabulary_sources (
  id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{1,60}$'),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  origin_url text NOT NULL CHECK (origin_url ~ '^https://'),
  license_spdx text NOT NULL CHECK (length(license_spdx) BETWEEN 1 AND 60),
  -- Unverified sources (FI-0073 "harvested") may be imported for development; the runtime only
  -- reads verified ones (see the view below).
  license_verified boolean NOT NULL,
  file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  entries integer NOT NULL CHECK (entries >= 0),
  excluded integer NOT NULL CHECK (excluded >= 0),
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE app.vocabulary_words (
  language text NOT NULL CHECK (language = 'en'),
  word text NOT NULL CHECK (length(word) BETWEEN 1 AND 100 AND word !~ '[[:cntrl:][:space:]]'),
  source_id text NOT NULL REFERENCES app.vocabulary_sources (id),
  PRIMARY KEY (language, word)
);
-- No word twice, whatever its letter case ("Tyre" and "tyre" are one word), across all sources.
CREATE UNIQUE INDEX vocabulary_words_once_idx ON app.vocabulary_words (language, lower(word));

-- The runtime sees words from verified sources only.
CREATE VIEW app.vocabulary AS
  SELECT w.language, w.word, w.source_id
    FROM app.vocabulary_words w
    JOIN app.vocabulary_sources s ON s.id = w.source_id
   WHERE s.license_verified;

GRANT SELECT ON app.vocabulary TO app_runtime, app_worker;

-- migrate:down
DROP VIEW app.vocabulary;
DROP TABLE app.vocabulary_words;
DROP TABLE app.vocabulary_sources;
