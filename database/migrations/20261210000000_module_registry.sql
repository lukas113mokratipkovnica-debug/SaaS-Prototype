-- migrate:up
-- F2 slice 2: module registry (ADR-0020 §3–§4). Taxonomy, modules and their immutable versions,
-- dependencies, conflicts, capabilities, industry templates and the releases that recorded them.
--
-- Platform reference data, like the F1 role catalog: no tenant data, so no row-level security.
-- Only the registration pipeline (core/modules syncRegistry, run as app_migrator by
-- `pnpm run registry:sync`) writes these tables. app_runtime may only read them.
--
-- A registered version is immutable: its functional manifest and digest never change and no row
-- is deleted. Only the catalog status (forward only) and the governance record of a version can
-- change, and only together with the release that changed them.

-- 1. Releases ----------------------------------------------------------------------------------
CREATE TABLE app.registry_releases (
  id uuid PRIMARY KEY,
  source_revision text NOT NULL CHECK (source_revision ~ '^([0-9a-f]{7,40}|local)$'),
  engine_version text NOT NULL CHECK (length(engine_version) BETWEEN 5 AND 64),
  summary jsonb NOT NULL CHECK (jsonb_typeof(summary) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Taxonomy: industries and capabilities, one tree per kind --------------------------------------
CREATE TABLE app.taxonomy_nodes (
  key text PRIMARY KEY CHECK (length(key) <= 120 AND key ~ '^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$'),
  kind text NOT NULL CHECK (kind IN ('industry', 'capability')),
  parent_key text,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 500),
  introduced_in uuid NOT NULL REFERENCES app.registry_releases (id),
  UNIQUE (key, kind),
  -- The first key segment names the tree; a child extends its parent's key in the same tree.
  CHECK (split_part(key, '.', 1) = kind),
  CHECK ((parent_key IS NULL) = (key = kind)),
  CHECK (parent_key IS NULL OR key LIKE parent_key || '.%'),
  FOREIGN KEY (parent_key, kind) REFERENCES app.taxonomy_nodes (key, kind)
);

-- 3. Modules and versions ------------------------------------------------------------------------
CREATE TABLE app.modules (
  id text PRIMARY KEY CHECK (length(id) <= 64 AND id ~ '^mod\.[a-z][a-z0-9]*(-[a-z0-9]+)*$'),
  kind text NOT NULL CHECK (kind IN ('horizontal', 'vertical', 'adapter')),
  introduced_in uuid NOT NULL REFERENCES app.registry_releases (id)
);

CREATE TABLE app.module_versions (
  module_id text NOT NULL REFERENCES app.modules (id),
  version text NOT NULL CHECK (
    length(version) <= 64
    AND version ~ '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'
  ),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  category_key text NOT NULL REFERENCES app.taxonomy_nodes (key),
  engine_range text NOT NULL CHECK (length(engine_range) BETWEEN 1 AND 64),
  -- The manifest without identity.status and governance, normalized by the SDK; sha256 of its
  -- canonical JSON (sorted keys) is the digest.
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object'),
  manifest_digest text NOT NULL CHECK (manifest_digest ~ '^[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('proposed', 'in_development', 'tested', 'available', 'deprecated', 'retired')),
  governance jsonb NOT NULL CHECK (jsonb_typeof(governance) = 'object'),
  release_id uuid NOT NULL REFERENCES app.registry_releases (id),
  status_release_id uuid NOT NULL REFERENCES app.registry_releases (id),
  PRIMARY KEY (module_id, version)
);

CREATE INDEX module_versions_status_idx ON app.module_versions (status);

CREATE TABLE app.module_dependencies (
  module_id text NOT NULL,
  version text NOT NULL,
  requires_module text NOT NULL REFERENCES app.modules (id),
  version_range text NOT NULL CHECK (length(version_range) BETWEEN 1 AND 64),
  PRIMARY KEY (module_id, version, requires_module),
  FOREIGN KEY (module_id, version) REFERENCES app.module_versions (module_id, version),
  CHECK (requires_module <> module_id)
);

CREATE TABLE app.module_conflicts (
  module_id text NOT NULL,
  version text NOT NULL,
  conflicts_with text NOT NULL CHECK (conflicts_with ~ '^mod\.[a-z][a-z0-9]*(-[a-z0-9]+)*$'),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  PRIMARY KEY (module_id, version, conflicts_with),
  FOREIGN KEY (module_id, version) REFERENCES app.module_versions (module_id, version),
  CHECK (conflicts_with <> module_id)
);

-- Capability matrix: which module version provides or requires which capability.
CREATE TABLE app.module_capabilities (
  module_id text NOT NULL,
  version text NOT NULL,
  capability_key text NOT NULL,
  capability_kind text NOT NULL DEFAULT 'capability' CHECK (capability_kind = 'capability'),
  relation text NOT NULL CHECK (relation IN ('provides', 'requires')),
  PRIMARY KEY (module_id, version, capability_key, relation),
  FOREIGN KEY (module_id, version) REFERENCES app.module_versions (module_id, version),
  FOREIGN KEY (capability_key, capability_kind) REFERENCES app.taxonomy_nodes (key, kind)
);

CREATE INDEX module_capabilities_capability_idx ON app.module_capabilities (capability_key, relation);

-- 4. Industry templates --------------------------------------------------------------------------
CREATE TABLE app.templates (
  id text PRIMARY KEY CHECK (length(id) <= 64 AND id ~ '^tpl\.[a-z][a-z0-9]*(-[a-z0-9]+)*$'),
  introduced_in uuid NOT NULL REFERENCES app.registry_releases (id)
);

CREATE TABLE app.template_versions (
  template_id text NOT NULL REFERENCES app.templates (id),
  version text NOT NULL CHECK (
    length(version) <= 64
    AND version ~ '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'
  ),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  -- The template without status; digest as for module versions.
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  definition_digest text NOT NULL CHECK (definition_digest ~ '^[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('proposed', 'in_development', 'tested', 'available', 'deprecated', 'retired')),
  release_id uuid NOT NULL REFERENCES app.registry_releases (id),
  status_release_id uuid NOT NULL REFERENCES app.registry_releases (id),
  PRIMARY KEY (template_id, version)
);

CREATE TABLE app.template_modules (
  template_id text NOT NULL,
  version text NOT NULL,
  module_id text NOT NULL REFERENCES app.modules (id),
  version_range text NOT NULL CHECK (length(version_range) BETWEEN 1 AND 64),
  PRIMARY KEY (template_id, version, module_id),
  FOREIGN KEY (template_id, version) REFERENCES app.template_versions (template_id, version)
);

CREATE TABLE app.template_industries (
  template_id text NOT NULL,
  version text NOT NULL,
  industry_key text NOT NULL,
  industry_kind text NOT NULL DEFAULT 'industry' CHECK (industry_kind = 'industry'),
  PRIMARY KEY (template_id, version, industry_key),
  FOREIGN KEY (template_id, version) REFERENCES app.template_versions (template_id, version),
  FOREIGN KEY (industry_key, industry_kind) REFERENCES app.taxonomy_nodes (key, kind)
);

-- 5. Immutability --------------------------------------------------------------------------------
CREATE FUNCTION app.catalog_status_rank(status text) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT
SET search_path = pg_catalog
AS $$
  SELECT CASE status
    WHEN 'proposed' THEN 0 WHEN 'in_development' THEN 1 WHEN 'tested' THEN 2
    WHEN 'available' THEN 3 WHEN 'deprecated' THEN 4 WHEN 'retired' THEN 5 END
$$;
REVOKE ALL ON FUNCTION app.catalog_status_rank(text) FROM PUBLIC;

-- Versions: no delete; an update may change only the status (forward only, with its release) and,
-- for modules, the governance record. Everything else is fixed at registration.
CREATE FUNCTION app.guard_registry_version() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'registered versions are never deleted (%)', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'status_release_id', 'governance'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'status_release_id', 'governance']) THEN
    RAISE EXCEPTION 'registered version %.% is immutable', TG_TABLE_NAME, OLD.version
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF app.catalog_status_rank(NEW.status) < app.catalog_status_rank(OLD.status) THEN
    RAISE EXCEPTION 'catalog status moves forward only (% -> %)', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status_release_id = OLD.status_release_id THEN
    RAISE EXCEPTION 'a status change records the release that made it'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.guard_registry_version() FROM PUBLIC;

CREATE TRIGGER module_versions_guard BEFORE UPDATE OR DELETE ON app.module_versions
  FOR EACH ROW EXECUTE FUNCTION app.guard_registry_version();
CREATE TRIGGER template_versions_guard BEFORE UPDATE OR DELETE ON app.template_versions
  FOR EACH ROW EXECUTE FUNCTION app.guard_registry_version();

-- Everything else in the registry is append-only (app.reject_mutation from the F1 foundation).
CREATE TRIGGER registry_releases_append_only BEFORE UPDATE OR DELETE ON app.registry_releases
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER taxonomy_nodes_append_only BEFORE UPDATE OR DELETE ON app.taxonomy_nodes
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER modules_append_only BEFORE UPDATE OR DELETE ON app.modules
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER module_dependencies_append_only BEFORE UPDATE OR DELETE ON app.module_dependencies
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER module_conflicts_append_only BEFORE UPDATE OR DELETE ON app.module_conflicts
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER module_capabilities_append_only BEFORE UPDATE OR DELETE ON app.module_capabilities
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER templates_append_only BEFORE UPDATE OR DELETE ON app.templates
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER template_modules_append_only BEFORE UPDATE OR DELETE ON app.template_modules
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER template_industries_append_only BEFORE UPDATE OR DELETE ON app.template_industries
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- 6. Privileges: read-only for the API ---------------------------------------------------------
GRANT SELECT ON
  app.registry_releases, app.taxonomy_nodes, app.modules, app.module_versions, app.module_dependencies,
  app.module_conflicts, app.module_capabilities, app.templates, app.template_versions,
  app.template_modules, app.template_industries
TO app_runtime;

-- migrate:down
-- Development only. Destructive; dbmate rollback is not exposed by scripts/dbmate.mjs.
DROP TABLE app.template_industries, app.template_modules, app.template_versions, app.templates,
  app.module_capabilities, app.module_conflicts, app.module_dependencies, app.module_versions, app.modules,
  app.taxonomy_nodes, app.registry_releases;
DROP FUNCTION app.guard_registry_version();
DROP FUNCTION app.catalog_status_rank(text);
