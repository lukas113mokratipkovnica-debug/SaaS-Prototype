-- migrate:up
-- Phase 03 (F3), part 4: Employees and shifts (#31), Task Management (#33), Web Chat intake (#01).
-- Conventions: see 20261220090000_mod_operations_settings_customers.sql.
-- Deliberately minimal personal data: no attendance tracking, no HR records, no surveillance.

-- 1. Employees (#31) -------------------------------------------------------------------------------
CREATE TABLE app.employees (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  -- Link to the employee's own login (a workspace member), so they can see their shifts and tasks.
  user_id uuid NULL,
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  job_title text NULL CHECK (job_title IS NULL OR length(job_title) <= 100),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, user_id) REFERENCES app.memberships (workspace_id, user_id)
);
CREATE UNIQUE INDEX employees_user_idx ON app.employees (workspace_id, user_id) WHERE user_id IS NOT NULL;

CREATE TABLE app.shifts (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  employee_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'cancelled')),
  -- Visible to the whole team (e.g. "front desk"). Nothing private is stored on a shift.
  public_note text NULL CHECK (public_note IS NULL OR length(public_note) <= 500),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, employee_id) REFERENCES app.employees (workspace_id, id),
  CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '16 hours'),
  CONSTRAINT shifts_no_overlap EXCLUDE USING gist (
    workspace_id WITH =, employee_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status = 'planned')
);
CREATE INDEX shifts_calendar_idx ON app.shifts (workspace_id, starts_at, id);

-- 2. Task Management (#33) -------------------------------------------------------------------------
CREATE TABLE app.tasks (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description text NULL CHECK (description IS NULL OR length(description) <= 4000),
  status text NOT NULL CHECK (status IN ('open', 'in_progress', 'done', 'cancelled')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  assignee_employee_id uuid NULL,
  due_at timestamptz NULL,
  -- Optional link to the business object the task is about (no FK: it may live in another module).
  subject_type text NULL CHECK (subject_type IS NULL OR subject_type IN ('order', 'booking', 'customer', 'stock_item', 'conversation')),
  subject_id uuid NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, assignee_employee_id) REFERENCES app.employees (workspace_id, id),
  CHECK ((subject_type IS NULL) = (subject_id IS NULL))
);
CREATE INDEX tasks_board_idx ON app.tasks (workspace_id, status, due_at NULLS LAST, id);
CREATE INDEX tasks_assignee_idx ON app.tasks (workspace_id, assignee_employee_id, status);

-- 3. Web Chat structured intake (#01) --------------------------------------------------------------
-- Deterministic intake only (F3). AI conversation arrives in F4 through the gateway and Policy Guard.
CREATE TABLE app.conversations (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  customer_id uuid NOT NULL,
  topic text NOT NULL CHECK (topic IN ('order', 'booking', 'general')),
  subject_id uuid NULL,
  status text NOT NULL CHECK (status IN ('waiting_for_staff', 'assigned', 'closed')),
  -- Handoff: the staff member who owns the conversation.
  assigned_user_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES app.customer_profiles (workspace_id, id),
  FOREIGN KEY (workspace_id, assigned_user_id) REFERENCES app.memberships (workspace_id, user_id),
  CHECK ((status = 'assigned') = (assigned_user_id IS NOT NULL) OR status = 'closed')
);
CREATE INDEX conversations_inbox_idx ON app.conversations (workspace_id, status, updated_at DESC);
CREATE INDEX conversations_customer_idx ON app.conversations (workspace_id, customer_id, updated_at DESC);

CREATE TABLE app.conversation_messages (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  author_type text NOT NULL CHECK (author_type IN ('customer', 'staff')),
  author_user_id uuid NOT NULL,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, conversation_id) REFERENCES app.conversations (workspace_id, id)
);
CREATE INDEX conversation_messages_thread_idx ON app.conversation_messages (workspace_id, conversation_id, created_at, id);
-- Rate limiting counts a sender's recent messages.
CREATE INDEX conversation_messages_rate_idx ON app.conversation_messages (workspace_id, author_user_id, created_at);
CREATE TRIGGER conversation_messages_append_only BEFORE UPDATE OR DELETE ON app.conversation_messages
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- 4. Row-level security ----------------------------------------------------------------------------
ALTER TABLE app.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.employees FORCE ROW LEVEL SECURITY;
ALTER TABLE app.shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.shifts FORCE ROW LEVEL SECURITY;
ALTER TABLE app.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tasks FORCE ROW LEVEL SECURITY;
ALTER TABLE app.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE app.conversation_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.conversation_messages FORCE ROW LEVEL SECURITY;

CREATE POLICY employees_rw ON app.employees FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY shifts_rw ON app.shifts FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY tasks_rw ON app.tasks FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY conversations_rw ON app.conversations FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY conversation_messages_select ON app.conversation_messages FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY conversation_messages_insert ON app.conversation_messages FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id()
    AND author_user_id = app.current_user_id());

GRANT SELECT, INSERT ON app.employees TO app_runtime;
GRANT UPDATE (display_name, job_title, active, updated_at, version) ON app.employees TO app_runtime;
GRANT SELECT, INSERT ON app.shifts TO app_runtime;
GRANT UPDATE (starts_at, ends_at, status, public_note, updated_at, version) ON app.shifts TO app_runtime;
GRANT SELECT, INSERT ON app.tasks TO app_runtime;
GRANT UPDATE (title, description, status, priority, assignee_employee_id, due_at, updated_at, version) ON app.tasks TO app_runtime;
GRANT SELECT, INSERT ON app.conversations TO app_runtime;
GRANT UPDATE (status, assigned_user_id, updated_at, version) ON app.conversations TO app_runtime;
GRANT SELECT, INSERT ON app.conversation_messages TO app_runtime;

-- migrate:down
-- Development only. Destructive; dbmate rollback is not exposed by scripts/dbmate.mjs.
DROP TABLE app.conversation_messages, app.conversations, app.tasks, app.shifts, app.employees;
