-- migrate:up
-- Review finding RR-2 (TODO 1.5, decision D-4): one member could use up an assistant's whole daily
-- token budget for everyone. Each member may now use at most this percentage of the assistant's
-- daily budget per day; the assistant-wide budget still applies on top. The default, a quarter, is
-- the proposal in D-4 until the Founder decides; owners and managers set it per assistant.
-- Existing assistants take the default. The applied migration 20261230090000 is not edited.
ALTER TABLE app.agent_profiles
  ADD COLUMN member_daily_share_percent smallint NOT NULL DEFAULT 25
    CHECK (member_daily_share_percent BETWEEN 1 AND 100);

-- Set at creation only (INSERT is already granted); no UPDATE grant, as no code path changes it.

-- migrate:down
-- Development only.
ALTER TABLE app.agent_profiles DROP COLUMN member_daily_share_percent;
