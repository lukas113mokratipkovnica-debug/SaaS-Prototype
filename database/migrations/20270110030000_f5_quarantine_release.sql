-- migrate:up
-- Independent release (F5): the member who triggered a health quarantine is recorded on the
-- profile, and that member cannot lift it again. The server enforces the rule in setProfileStatus;
-- the column is cleared whenever the profile leaves quarantine.

ALTER TABLE app.agent_profiles ADD COLUMN health_quarantined_by uuid NULL;
ALTER TABLE app.agent_profiles
  ADD CONSTRAINT agent_profiles_health_quarantined_by_fk
  FOREIGN KEY (workspace_id, health_quarantined_by) REFERENCES app.memberships (workspace_id, user_id);
ALTER TABLE app.agent_profiles
  ADD CONSTRAINT agent_profiles_health_quarantine_status_check
  CHECK (health_quarantined_by IS NULL OR status = 'quarantined');
GRANT UPDATE (health_quarantined_by) ON app.agent_profiles TO app_runtime;

-- migrate:down
ALTER TABLE app.agent_profiles DROP CONSTRAINT agent_profiles_health_quarantine_status_check;
ALTER TABLE app.agent_profiles DROP CONSTRAINT agent_profiles_health_quarantined_by_fk;
ALTER TABLE app.agent_profiles DROP COLUMN health_quarantined_by;
