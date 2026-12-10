CREATE SCHEMA IF NOT EXISTS cic;
CREATE TABLE IF NOT EXISTS cic.knowledge (
  id uuid PRIMARY KEY,
  scope text NOT NULL CHECK (scope ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$'),
  topic text NOT NULL CHECK (length(topic) BETWEEN 1 AND 200),
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 16000),
  source text NOT NULL CHECK (length(source) BETWEEN 1 AND 2000),
  license text NOT NULL CHECK (length(license) BETWEEN 1 AND 200),
  digest text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewer text,
  review_note text,
  UNIQUE (scope,digest),
  UNIQUE (scope,id),
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english'::regconfig,topic),'A') ||
    setweight(to_tsvector('english'::regconfig,content),'B')
  ) STORED
);
CREATE INDEX IF NOT EXISTS knowledge_scope_status ON cic.knowledge(scope,status);
CREATE INDEX IF NOT EXISTS knowledge_search ON cic.knowledge USING gin(search_vector) WHERE status='approved';
CREATE TABLE IF NOT EXISTS cic.feedback (
  id uuid PRIMARY KEY,
  scope text NOT NULL,
  question text NOT NULL,
  outcome text NOT NULL CHECK(outcome IN ('success','failure')),
  lesson text NOT NULL,
  candidate_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(scope,candidate_id) REFERENCES cic.knowledge(scope,id)
);
CREATE TABLE IF NOT EXISTS cic.audit (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  timestamp timestamptz NOT NULL DEFAULT now(),
  action text NOT NULL,
  scope text NOT NULL,
  record_id uuid NOT NULL,
  detail jsonb NOT NULL,
  FOREIGN KEY(scope,record_id) REFERENCES cic.knowledge(scope,id)
);
