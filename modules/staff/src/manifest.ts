import type { ModuleManifestInput } from '@saas/module-sdk';

/**
 * Module SDK manifest of Employees (#31) with the basic team shift roster, ADR-0020. Every
 * statement is derived from this package's code (`index.ts`) and `database/migrations`. The
 * manifest REQUESTS grants; the role table in `@saas/module-kernel` (MODULE_ROLE_PERMISSIONS) still
 * decides at runtime until the registry takes over (a unit test in `@saas/module-catalog` keeps
 * both equal).
 */
export const MANIFEST = {
  manifestVersion: 1,
  identity: {
    id: 'mod.employees',
    version: '0.1.0',
    name: 'Employees',
    owner: 'Platform team',
    category: 'capability.workforce.employees',
    kind: 'horizontal',
    industries: ['*'],
    provenance: { origin: 'first_party', package: '@saas/mod-staff', path: 'modules/staff' },
    status: 'tested',
  },
  domain: {
    purpose:
      'Single source of truth for the employees of a workspace and the team shift roster; tasks assign work to employees through this interface.',
    entities: [
      {
        name: 'Employee',
        description: 'A person who works in the business, optionally linked to a staff login.',
        sourceOfTruth: true,
      },
      {
        name: 'Shift',
        description: 'A planned working window of one employee, with an optional public note.',
        sourceOfTruth: true,
      },
    ],
    invariants: [
      'An employee can be linked only to a staff login (owner, manager, shift lead or operator), and a login is linked to at most one employee.',
      'Shifts of one employee never overlap (database exclusion constraint, also under races); an overlap is a conflict.',
      'A shift lasts at most 16 hours and ends after it starts; the roster range is at most 62 days.',
      'Shifts can be planned only for active employees, and an employee with planned future shifts cannot be deactivated.',
      'A cancelled shift cannot be changed; a shift is moved or cancelled, never both in one command.',
      'Changes need the expected version; a concurrent change is a conflict.',
    ],
    stateMachines: [
      {
        entity: 'Shift',
        states: ['planned', 'cancelled'],
        initial: 'planned',
        terminal: ['cancelled'],
        transitions: [
          { from: 'planned', to: 'planned', action: 'change' },
          { from: 'planned', to: 'cancelled', action: 'cancel' },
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
        name: 'app.employees',
        classification: 'personal',
        retention: 'Kept while the workspace exists; no retention or erasure job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
      {
        name: 'app.shifts',
        classification: 'personal',
        retention: 'Kept while the workspace exists; no retention or erasure job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
    ],
    migrations: ['20261220093000_mod_staff_tasks_webchat.sql'],
  },
  api: {
    routes: [],
    events: {
      emits: [
        'employee.created.v1',
        'employee.updated.v1',
        'shift.planned.v1',
        'shift.changed.v1',
        'shift.cancelled.v1',
      ],
      consumes: [],
    },
  },
  ui: { notApplicable: 'No user interface exists yet; the web application starts in a later phase.' },
  policy: {
    permissions: [
      {
        key: 'staff.read',
        description: 'Read the employee list and the team shift roster',
        access: 'read',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'operator',
      },
      {
        key: 'staff.manage',
        description: 'Create and change employees, plan, move and cancel shifts',
        access: 'write',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'manager',
      },
    ],
    defaultGrants: {
      owner: ['staff.read', 'staff.manage'],
      manager: ['staff.read', 'staff.manage'],
      shift_lead: ['staff.read'],
      operator: ['staff.read'],
      support_readonly: ['staff.read'],
    },
    approvals: [],
    auditEvents: ['employee.created', 'employee.updated', 'shift.planned', 'shift.changed', 'shift.cancelled'],
    sideEffects: [],
  },
  workflow: { notApplicable: 'Commands run synchronously in one transaction; there is no background workflow.' },
  intelligence: { notApplicable: 'No assistant tools yet; assistant access arrives through the F4 gateway.' },
  configuration: { fields: [] },
  dependencies: {
    engine: '^1.0.0',
    requires: [],
    conflicts: [],
    capabilities: { provides: ['capability.workforce.employees'], requires: [] },
  },
  operations: {
    quotas: [],
    health: [
      {
        key: 'tables_reachable',
        description:
          'Declared check: the employee and shift tables answer a workspace-scoped query. No live probe exists yet.',
      },
    ],
    resources: 'light',
    degradation:
      'When the module is not enabled for a workspace its commands are refused with module_not_enabled; data is kept. Task assignment that needs employees is refused too.',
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
      'tests/integration/f3/team.test.ts',
      'tests/integration/f3/hardening.test.ts',
    ],
  },
} satisfies ModuleManifestInput;
