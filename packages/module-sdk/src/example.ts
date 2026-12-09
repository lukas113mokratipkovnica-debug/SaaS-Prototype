import type { IndustryTemplateInput } from './template.js';
import type { ModuleManifestInput } from './manifest.js';

/**
 * Worked example for the developer guide (`docs/guides/module-sdk.md`) and the SDK tests. It is
 * a documentation sample with status `proposed`: it is not registered, not in the catalog and
 * never offered to a workspace. Every section shows the smallest honest declaration.
 */
export const EXAMPLE_MANIFEST = {
  manifestVersion: 1,
  identity: {
    id: 'mod.appointment-reminders',
    version: '0.1.0',
    name: 'Appointment reminders',
    owner: 'Platform team',
    category: 'capability.scheduling.reminders',
    kind: 'horizontal',
    industries: ['*'],
    provenance: {
      origin: 'first_party',
      package: '@saas/mod-appointment-reminders',
      path: 'modules/appointment-reminders',
    },
    status: 'proposed',
  },
  domain: {
    purpose: 'Send customers a reminder before a booked appointment and record whether it was delivered.',
    entities: [
      { name: 'Reminder', description: 'One planned reminder for one booking.', sourceOfTruth: true },
      {
        name: 'Booking',
        description: 'Read through the booking module interface, never its tables.',
        sourceOfTruth: false,
      },
    ],
    invariants: [
      'At most one reminder per booking and offset.',
      'A reminder is never sent for a cancelled booking.',
      'Reminders are sent only from the outbox, after commit.',
    ],
    stateMachines: [
      {
        entity: 'Reminder',
        states: ['planned', 'sent', 'failed', 'cancelled'],
        initial: 'planned',
        terminal: ['sent', 'cancelled'],
        transitions: [
          { from: 'planned', to: 'sent', action: 'deliver' },
          { from: 'planned', to: 'failed', action: 'deliver' },
          { from: 'failed', to: 'planned', action: 'retry' },
          { from: 'planned', to: 'cancelled', action: 'cancel' },
          { from: 'failed', to: 'cancelled', action: 'cancel' },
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
        name: 'app.appointment_reminders',
        classification: 'personal',
        retention: '90 days after the appointment',
        exportable: true,
        deletion: 'with_workspace',
      },
    ],
    migrations: ['20261215000000_appointment_reminders.sql'],
  },
  api: {
    routes: [
      { method: 'GET', path: '/reminders', permission: 'reminders.read', idempotent: true },
      { method: 'POST', path: '/reminders/:reminderId/cancel', permission: 'reminders.manage', idempotent: true },
    ],
    events: { emits: ['reminders.reminder_sent.v1'], consumes: ['bookings.booking_confirmed.v1'] },
  },
  ui: {
    navigation: [{ key: 'reminders', label: 'Reminders', permission: 'reminders.read' }],
    views: [{ key: 'reminder_list', kind: 'list', permission: 'reminders.read' }],
  },
  policy: {
    permissions: [
      {
        key: 'reminders.read',
        description: 'See planned and sent reminders.',
        access: 'read',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'operator',
      },
      {
        key: 'reminders.manage',
        description: 'Cancel or retry reminders.',
        access: 'write',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'shift_lead',
      },
    ],
    defaultGrants: {
      owner: ['reminders.read', 'reminders.manage'],
      manager: ['reminders.read', 'reminders.manage'],
      shift_lead: ['reminders.read', 'reminders.manage'],
      operator: ['reminders.read'],
      support_readonly: ['reminders.read'],
    },
    approvals: [],
    auditEvents: ['reminders.cancelled'],
    sideEffects: [{ kind: 'notification', via: 'outbox' }],
  },
  workflow: {
    workflows: [
      {
        key: 'send_reminder',
        trigger: 'schedule',
        description: 'Deliver planned reminders whose time has come.',
        humanReview: false,
        retries: { max: 3 },
        compensation: null,
      },
    ],
  },
  intelligence: { notApplicable: 'Reminders are rule-based; no assistant tool is needed.' },
  configuration: {
    fields: [
      {
        key: 'lead_time',
        type: 'duration_minutes',
        description: 'How long before the appointment the reminder is sent.',
        default: 1440,
        min: 30,
        max: 10080,
      },
      {
        key: 'channel',
        type: 'enum',
        description: 'Delivery channel.',
        default: 'email',
        values: ['email', 'sms'],
      },
    ],
  },
  dependencies: {
    engine: '^1.0.0',
    requires: [{ module: 'mod.booking', range: '^0.1.0' }],
    conflicts: [],
    capabilities: { provides: ['capability.scheduling.reminders'], requires: ['capability.scheduling.booking'] },
  },
  operations: {
    quotas: [{ key: 'reminders.sent', kind: 'usage', unit: 'message', description: 'Reminders sent per month.' }],
    health: [{ key: 'outbox_lag', description: 'Oldest unsent reminder due in the past.' }],
    resources: 'light',
    degradation: 'If delivery fails, reminders stay planned or failed and are retried; bookings are unaffected.',
    upgrade: { strategy: 'additive', notes: 'New columns are nullable; no data rewrite.' },
    runbook: 'docs/guides/module-sdk.md',
  },
  governance: {
    license: 'UNLICENSED',
    risk: 'low',
    complianceReview: 'not_required',
    sensitiveActivation: false,
    securityReview: 'none',
    testEvidence: [],
  },
} satisfies ModuleManifestInput;

/** Worked template example: a small service business. Documentation only, like the manifest. */
export const EXAMPLE_TEMPLATE = {
  templateVersion: 1,
  id: 'tpl.example-salon',
  version: '0.1.0',
  name: 'Example salon',
  description: 'Bookings with reminders for a small appointment-based business.',
  industries: ['industry.personal-services.salon'],
  status: 'proposed',
  modules: [
    { module: 'mod.booking', range: '^0.1.0', config: {} },
    { module: 'mod.appointment-reminders', range: '^0.1.0', config: { lead_time: 720 } },
  ],
  roleProfiles: [
    { key: 'owner', role: 'owner', label: 'Owner' },
    { key: 'front_desk', role: 'operator', label: 'Front desk' },
    { key: 'client', role: 'customer', label: 'Client' },
  ],
  assistantProfiles: [
    { key: 'booking_helper', purpose: 'Answers booking questions for staff.', tier: 1, modules: ['mod.booking'] },
  ],
  navigation: [{ module: 'mod.appointment-reminders', key: 'reminders' }],
  settings: { timeZone: 'Europe/Zagreb', currency: 'EUR', weekStartsOn: 'monday' },
} satisfies IndustryTemplateInput;
