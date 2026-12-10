CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS cic.embeddings (
 scope text NOT NULL, knowledge_id uuid NOT NULL, model text NOT NULL,
 dimensions integer NOT NULL CHECK(dimensions BETWEEN 1 AND 4096), embedding vector NOT NULL,
 CHECK(vector_dims(embedding)=dimensions), PRIMARY KEY(scope,knowledge_id,model),
 FOREIGN KEY(scope,knowledge_id) REFERENCES cic.knowledge(scope,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS embeddings_lookup ON cic.embeddings(scope,model,dimensions);
CREATE TABLE IF NOT EXISTS cic.intent_examples (
 id uuid PRIMARY KEY, scope text NOT NULL, text text NOT NULL CHECK(length(text) BETWEEN 1 AND 2000),
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 80), split text NOT NULL CHECK(split IN ('train','test')),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(scope,text)
);
CREATE INDEX IF NOT EXISTS intent_scope_split ON cic.intent_examples(scope,split);
CREATE TABLE IF NOT EXISTS cic.interactions (
 id uuid PRIMARY KEY, scope text NOT NULL, question text NOT NULL, answer text NOT NULL,
 provider text NOT NULL, source_ids uuid[] NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 rating text CHECK(rating IN ('success','failure')), lesson text, candidate_id uuid,
 FOREIGN KEY(scope,candidate_id) REFERENCES cic.knowledge(scope,id)
);
CREATE INDEX IF NOT EXISTS interaction_scope ON cic.interactions(scope,created_at);
