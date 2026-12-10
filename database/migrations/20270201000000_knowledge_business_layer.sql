-- migrate:up
-- The Knowledge, business layer (FI-0086, FI-0089, TASK-0035). Adds the missing parts of the
-- CIC starter to the F4 knowledge store instead of building a second one: a licence per document,
-- a "rejected" status for drafts staff turn down, and one document per content digest per
-- workspace. Workspace isolation, forced RLS and grants are unchanged.

-- Existing documents were written by the business itself, so their licence is "internal".
ALTER TABLE app.knowledge_documents
  ADD COLUMN license text NOT NULL DEFAULT 'internal' CHECK (length(license) BETWEEN 1 AND 200);

ALTER TABLE app.knowledge_documents DROP CONSTRAINT knowledge_documents_status_check;
ALTER TABLE app.knowledge_documents
  ADD CONSTRAINT knowledge_documents_status_check CHECK (status IN ('draft', 'approved', 'rejected', 'retired'));

-- The same title and body are stored once per workspace; a repeated import returns the first id.
CREATE UNIQUE INDEX knowledge_documents_digest_idx ON app.knowledge_documents (workspace_id, content_sha256);

-- migrate:down
UPDATE app.knowledge_documents SET status = 'retired' WHERE status = 'rejected';
DROP INDEX app.knowledge_documents_digest_idx;
ALTER TABLE app.knowledge_documents DROP CONSTRAINT knowledge_documents_status_check;
ALTER TABLE app.knowledge_documents
  ADD CONSTRAINT knowledge_documents_status_check CHECK (status IN ('draft', 'approved', 'retired'));
ALTER TABLE app.knowledge_documents DROP COLUMN license;
