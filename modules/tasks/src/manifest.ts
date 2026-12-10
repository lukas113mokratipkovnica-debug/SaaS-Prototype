import type { ModuleManifestInput } from '@saas/module-sdk';

/**
 * Module SDK manifest of Task Management (#33, ADR-0020). Every statement is derived from this
 * package's code (`index.ts`, `state.ts`) and `database/migrations`. The manifest REQUESTS grants;
 * the role table in `@saas/module-kernel` (MODULE_ROLE_PERMISSIONS) still decides at runtime until
 * the registry takes over (a unit test in `@saas/module-catalog` keeps both equal).
 */
export const MANIFEST = {
  manifestVersion: 1,
  identity: {
    id: 'mod.task-management',
    version: '0.1.0',
    name: 'Task Management',
    owner: 'Platform team',
    category: 'capability.operations.tasks',
    kind: 'horizontal',
    industries: ['*'],
    provenance: { origin: 'first_party', package: '@saas/mod-tasks', path: 'modules/tasks' },
    status: 'tested',
  },
  domain: {
    purpose:
      'Operational to-dos for the team, assigned to employees and optionally linked to an order, booking, customer, stock item or conversation by reference only.',
    entities: [
      {
        name: 'Task',
        description:
          'Title, description, priority, due time, assignee employee, status and an optional subject reference.',
        sourceOfTruth: true,
      },
      {
        name: 'Employee',
        description: 'Read through the employees module interface, never its tables.',
        sourceOfTruth: false,
      },
    ],
    invariants: [
      'A task is assigned only to an active employee.',
      'Managers (tasks.manage) create, assign and cancel any task; a team member with tasks.work creates tasks only for themselves and changes only tasks assigned to them.',
      'Only managers cancel a task; a done or cancelled task cannot be reassigned until it is reopened.',
      'A subject link is a reference only: it grants no access to the order, booking, customer, stock item or conversation.',
      'Changes need the expected version; a concurrent change is a conflict.',
      'Assignment notifications are in-app rows written in the same transaction; no external message is sent.',
    ],
    stateMachines: [
      {
        entity: 'Task',
        states: ['open', 'in_progress', 'done', 'cancelled'],
        initial: 'open',
        terminal: ['cancelled'],
        transitions: [
          { from: 'open', to: 'in_progress', action: 'start' },
          { from: 'open', to: 'done', action: 'finish' },
          { from: 'in_progress', to: 'done', action: 'finish' },
          { from: 'done', to: 'open', action: 'reopen' },
          { from: 'in_progress', to: 'open', action: 'reopen' },
          { from: 'open', to: 'cancelled', action: 'cancel' },
          { from: 'in_progress', to: 'cancelled', action: 'cancel' },
        ],
      },
    ],
    money: 'none',
    time: 'utc_with_workspace_time_zone',
    units: [],
  },
  data: {
    tables: [
      {
        name: 'app.tasks',
        classification: 'internal',
        retention: 'Kept while the workspace exists; no retention job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
    ],
    migrations: ['20261220093000_mod_staff_tasks_webchat.sql'],
  },
  api: {
    routes: [],
    events: { emits: ['task.created.v1', 'task.assigned.v1', 'task.status_changed.v1'], consumes: [] },
  },
  ui: { notApplicable: 'No user interface exists yet; the web application starts in a later phase.' },
  policy: {
    permissions: [
      {
        key: 'tasks.read',
        description: 'Read the task board',
        access: 'read',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'operator',
      },
      {
        key: 'tasks.manage',
        description: 'Create, assign and cancel any task',
        access: 'write',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'shift_lead',
      },
      {
        key: 'tasks.work',
        description: 'Start, finish and reopen tasks assigned to yourself',
        access: 'write',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'operator',
      },
    ],
    defaultGrants: {
      owner: ['tasks.read', 'tasks.manage', 'tasks.work'],
      manager: ['tasks.read', 'tasks.manage', 'tasks.work'],
      shift_lead: ['tasks.read', 'tasks.manage', 'tasks.work'],
      operator: ['tasks.read', 'tasks.work'],
      support_readonly: ['tasks.read'],
    },
    approvals: [],
    auditEvents: ['task.created', 'task.assigned', 'task.start', 'task.finish', 'task.reopen', 'task.cancel'],
    sideEffects: [],
  },
  workflow: { notApplicable: 'Commands run synchronously in one transaction; there is no background workflow.' },
  intelligence: { notApplicable: 'No assistant tools yet; assistant access arrives through the F4 gateway.' },
  configuration: { fields: [] },
  dependencies: {
    engine: '^1.0.0',
    requires: [{ module: 'mod.employees', range: '^0.1.0' }],
    conflicts: [],
    capabilities: {
      provides: ['capability.operations.tasks'],
      requires: ['capability.workforce.employees'],
    },
  },
  operations: {
    quotas: [],
    health: [
      {
        key: 'overdue_tasks',
        description: 'taskCounts reports open and overdue tasks for the operational overview.',
      },
    ],
    resources: 'light',
    degradation:
      'When the module (or the employees module it assigns to) is not enabled for a workspace, task commands are refused with module_not_enabled; data is kept.',
    upgrade: {
      strategy: 'additive',
      notes: 'Additive migrations only; no data rewrite. A changed manifest is a new version.',
    },
    runbook: 'docs/HANDOFF.md',
  },
  governance: {
    license: 'UNLICENSED',
    risk: 'medium',
    complianceReview: 'required',
    sensitiveActivation: false,
    securityReview: 'requested',
    testEvidence: [
      'tests/integration/f3/catalog-lifecycle.test.ts',
      'modules/tasks/src/state.test.ts',
      'tests/integration/f3/team.test.ts',
      'tests/integration/f3/hardening.test.ts',
    ],
  },
} satisfies ModuleManifestInput;
