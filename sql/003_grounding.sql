ALTER TABLE cic.interactions ADD COLUMN IF NOT EXISTS answer_status text NOT NULL DEFAULT 'legacy';
ALTER TABLE cic.interactions ADD COLUMN IF NOT EXISTS evidence jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE cic.interactions ADD COLUMN IF NOT EXISTS assessment jsonb;
CREATE TABLE IF NOT EXISTS cic.knowledge_gaps (
  scope text NOT NULL CHECK (scope ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$'),
  question_key text NOT NULL,
  question text NOT NULL CHECK(length(question) BETWEEN 1 AND 2000),
  reason text NOT NULL,
  occurrences integer NOT NULL DEFAULT 1 CHECK(occurrences > 0),
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolution_id uuid REFERENCES cic.knowledge(id),
  PRIMARY KEY(scope,question_key)
);
CREATE INDEX IF NOT EXISTS knowledge_gaps_open ON cic.knowledge_gaps(scope,occurrences DESC,last_seen DESC) WHERE resolved_at IS NULL;
