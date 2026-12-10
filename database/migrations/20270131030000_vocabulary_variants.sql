-- migrate:up
-- British and American spellings of the same English word (FI-0073, knowledge bot collection
-- phase), used for search normalization and spelling suggestions. Platform reference data like
-- app.vocabulary_words: no workspace column, no RLS; only the migration role writes it through
-- the reviewed importer (scripts/vocabulary-import.mjs).

CREATE TABLE app.vocabulary_variants (
  language text NOT NULL CHECK (language = 'en'),
  british text NOT NULL CHECK (british ~ '^[a-z][a-z''-]{0,99}$'),
  american text NOT NULL CHECK (american ~ '^[a-z][a-z''-]{0,99}$'),
  source_id text NOT NULL REFERENCES app.vocabulary_sources (id),
  PRIMARY KEY (language, british, american),
  CHECK (british <> american)
);
-- No pair twice, whatever its letter case, across all sources.
CREATE UNIQUE INDEX vocabulary_variants_once_idx
  ON app.vocabulary_variants (language, lower(british), lower(american));
CREATE INDEX vocabulary_variants_american_idx ON app.vocabulary_variants (language, american);

-- The runtime sees pairs from verified sources only.
CREATE VIEW app.vocabulary_spelling AS
  SELECT v.language, v.british, v.american, v.source_id
    FROM app.vocabulary_variants v
    JOIN app.vocabulary_sources s ON s.id = v.source_id
   WHERE s.license_verified;

GRANT SELECT ON app.vocabulary_spelling TO app_runtime, app_worker;

-- migrate:down
DROP VIEW app.vocabulary_spelling;
DROP TABLE app.vocabulary_variants;
