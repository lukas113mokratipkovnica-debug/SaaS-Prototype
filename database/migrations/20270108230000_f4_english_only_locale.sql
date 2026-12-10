-- migrate:up
-- English is the only application language (Amendment V2.2, FD-0015, ADR-0019). New knowledge
-- documents, and any change of a document's locale, must use 'en'. Documents stored earlier keep
-- their locale and content: business data is never deleted or translated automatically. A CHECK
-- constraint would also block approving or retiring those stored documents (PostgreSQL checks it
-- on every row update), so a trigger checks only inserts and locale changes.
-- The applied migration 20261230090000 is not edited.
CREATE FUNCTION app.require_english_locale() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.locale IS DISTINCT FROM 'en' THEN
    RAISE EXCEPTION 'locale must be en (English is the only application language)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app.require_english_locale() FROM PUBLIC;

CREATE TRIGGER knowledge_documents_english_only BEFORE INSERT OR UPDATE OF locale ON app.knowledge_documents
  FOR EACH ROW EXECUTE FUNCTION app.require_english_locale();

-- migrate:down
-- Development only.
DROP TRIGGER knowledge_documents_english_only ON app.knowledge_documents;
DROP FUNCTION app.require_english_locale();
