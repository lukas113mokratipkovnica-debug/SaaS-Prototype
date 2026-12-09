-- migrate:up
-- F1 review finding L3: a support grant is bound to the session that passed the MFA step-up and
-- ends with it (logout, revoke-all, expiry). Grants created before this column existed have no
-- session and can no longer be used: fail closed.
ALTER TABLE app.support_access_grants ADD COLUMN session_id uuid NULL REFERENCES app.sessions (id);
CREATE INDEX support_access_grants_session_idx ON app.support_access_grants (session_id)
  WHERE session_id IS NOT NULL;
COMMENT ON COLUMN app.support_access_grants.session_id IS
  'Session that opened the grant; the grant is usable only from this live session.';

-- F1 review finding L4: denials are now recorded as security events, but no role could read
-- them (only INSERT for app_runtime). Incident response reads them through the ops role, the same
-- out-of-band path that manages platform roles. The API and the worker still cannot read them.
CREATE POLICY security_events_ops_read ON app.security_events FOR SELECT TO app_migrator USING (true);

-- migrate:down
-- Development only; dbmate rollback is not exposed by scripts/dbmate.mjs.
DROP POLICY security_events_ops_read ON app.security_events;
DROP INDEX app.support_access_grants_session_idx;
ALTER TABLE app.support_access_grants DROP COLUMN session_id;
