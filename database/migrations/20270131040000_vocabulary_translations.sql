-- migrate:up
-- Translations of English vocabulary into the product languages the Founder approved (FI-0064 to
-- FI-0066: de, es, ro, hr). Platform reference data like app.vocabulary_words: no workspace
-- column, no RLS; only the migration role writes it through the reviewed importer
-- (scripts/vocabulary-import.mjs). Texts are stored in Unicode NFC.

CREATE TABLE app.vocabulary_translations (
  source_language text NOT NULL CHECK (source_language = 'en'),
  target_language text NOT NULL CHECK (target_language IN ('de', 'es', 'ro', 'hr')), -- english-only: allow FI-0066 approved product languages
  source_text text NOT NULL
    CHECK (length(source_text) BETWEEN 1 AND 200 AND source_text !~ '[[:cntrl:]]' AND source_text = btrim(source_text)),
  target_text text NOT NULL
    CHECK (length(target_text) BETWEEN 1 AND 200 AND target_text !~ '[[:cntrl:]]' AND target_text = btrim(target_text)),
  source_id text NOT NULL REFERENCES app.vocabulary_sources (id),
  PRIMARY KEY (target_language, source_text, target_text)
);
-- One entry per target expression whatever its letter case; an English meaning may repeat,
-- because languages do not map one to one.
CREATE UNIQUE INDEX vocabulary_translations_once_idx
  ON app.vocabulary_translations (target_language, lower(target_text));
CREATE INDEX vocabulary_translations_source_idx
  ON app.vocabulary_translations (target_language, lower(source_text));

-- The runtime sees translations from verified sources only.
CREATE VIEW app.vocabulary_translation AS
  SELECT t.source_language, t.target_language, t.source_text, t.target_text, t.source_id
    FROM app.vocabulary_translations t
    JOIN app.vocabulary_sources s ON s.id = t.source_id
   WHERE s.license_verified;

GRANT SELECT ON app.vocabulary_translation TO app_runtime, app_worker;

-- migrate:down
DROP VIEW app.vocabulary_translation;
DROP TABLE app.vocabulary_translations;
