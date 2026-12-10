import type { ModuleManifestInput } from '@saas/module-sdk';

/**
 * Module SDK manifest of Reservations (#14) with Calendar availability (#13) and Reminders (#15),
 * ADR-0020. Every statement is derived from this package's code (`index.ts`, `slots.ts`,
 * `reminders.ts`), `database/migrations` and `apps/api/src/business.ts`. The manifest REQUESTS
 * grants; the role table in `@saas/module-kernel` (MODULE_ROLE_PERMISSIONS) still decides at
 * runtime until the registry takes over (a unit test in `@saas/module-catalog` keeps both equal).
 */
export const MANIFEST = {
  manifestVersion: 1,
  identity: {
    id: 'mod.reservations',
    version: '0.1.0',
    name: 'Reservations, calendar availability and reminders',
    owner: 'Platform team',
    category: 'capability.scheduling.reservations',
    kind: 'horizontal',
    industries: ['*'],
    provenance: { origin: 'first_party', package: '@saas/mod-booking', path: 'modules/booking' },
    status: 'tested',
  },
  domain: {
    purpose:
      'Single source of truth for bookable resources, free slots and appointments (appointment to confirmation), with in-app reminders before the start. Customers book for themselves; staff book for any active customer.',
    entities: [
      {
        name: 'Bookable resource',
        description: 'A staff member, room, equipment, table or other thing that can be booked.',
        sourceOfTruth: true,
      },
      {
        name: 'Booking',
        description: 'One appointment of one customer for one service on one resource, with a price snapshot.',
        sourceOfTruth: true,
      },
      { name: 'Booking note', description: 'Internal or private staff note about a booking.', sourceOfTruth: true },
      {
        name: 'Booking reminder',
        description: 'One scheduled in-app reminder per booking, delivered by the worker.',
        sourceOfTruth: true,
      },
      {
        name: 'Service and customer profile',
        description: 'Read through the catalogue and customer module interfaces, never their tables.',
        sourceOfTruth: false,
      },
    ],
    invariants: [
      'Two confirmed bookings of one resource never overlap (exclusion constraint); a cancelled booking releases its slot.',
      'A start must lie on the slot grid, inside opening hours, after the minimum notice and within the booking horizon, all in the workspace time zone.',
      'Only active services of the workspace currency can be booked; the price is copied into the booking.',
      'A customer books and changes only their own bookings; others are reported as not found, and customers cannot change a booking inside the cancellation cutoff.',
      'A booking can be rescheduled or cancelled only while confirmed, and closed (completed or no_show) only after it started.',
      'Changes need the expected version; a concurrent change is a conflict.',
      'A reminder is scheduled only for a customer with a login and reminder consent, and only when it is still due in the future.',
      'Reminder delivery is at least once, claimed with a lease and fencing token; after the last attempt the reminder is failed and visible to staff.',
      'Withdrawing reminder consent cancels the scheduled reminders of that customer; giving consent back does not resurrect them.',
      'Reminders are in-app only: there is no email, SMS or WhatsApp adapter, and nothing is pretended to be sent.',
    ],
    stateMachines: [
      {
        entity: 'Booking',
        states: ['confirmed', 'cancelled', 'completed', 'no_show'],
        initial: 'confirmed',
        terminal: ['cancelled', 'completed', 'no_show'],
        transitions: [
          { from: 'confirmed', to: 'confirmed', action: 'reschedule' },
          { from: 'confirmed', to: 'cancelled', action: 'cancel' },
          { from: 'confirmed', to: 'completed', action: 'close' },
          { from: 'confirmed', to: 'no_show', action: 'close' },
        ],
      },
      {
        entity: 'Booking reminder',
        states: ['scheduled', 'sent', 'failed', 'cancelled'],
        initial: 'scheduled',
        terminal: [],
        transitions: [
          { from: 'scheduled', to: 'sent', action: 'deliver' },
          { from: 'scheduled', to: 'failed', action: 'deliver' },
          { from: 'scheduled', to: 'cancelled', action: 'cancel' },
          { from: 'scheduled', to: 'scheduled', action: 'reschedule' },
          { from: 'sent', to: 'scheduled', action: 'reschedule' },
          { from: 'failed', to: 'scheduled', action: 'reschedule' },
          { from: 'cancelled', to: 'scheduled', action: 'reschedule' },
        ],
      },
    ],
    money: 'integer_minor_units',
    time: 'utc_with_workspace_time_zone',
    units: [],
  },
  data: {
    tables: [
      {
        name: 'app.bookable_resources',
        classification: 'internal',
        retention: 'Kept while the workspace exists; no retention job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
      {
        name: 'app.bookings',
        classification: 'personal',
        retention: 'Kept while the workspace exists; no retention or erasure job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
      {
        name: 'app.booking_notes',
        classification: 'sensitive',
        retention: 'Kept while the workspace exists; no retention or erasure job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
      {
        name: 'app.booking_reminders',
        classification: 'personal',
        retention: 'Kept while the workspace exists; no retention job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
    ],
    migrations: ['20261220092000_mod_orders_bookings.sql'],
  },
  api: {
    routes: [
      { method: 'GET', path: '/resources', permission: 'workspace_member', idempotent: true },
      { method: 'POST', path: '/resources', permission: 'operations.configure', idempotent: true },
      { method: 'GET', path: '/availability', permission: 'workspace_member', idempotent: true },
      { method: 'GET', path: '/calendar', permission: 'bookings.read', idempotent: true },
      { method: 'POST', path: '/bookings', permission: 'workspace_member', idempotent: true },
      { method: 'GET', path: '/bookings/mine', permission: 'bookings.read_own', idempotent: true },
      { method: 'GET', path: '/bookings/:bookingId', permission: 'workspace_member', idempotent: true },
      { method: 'POST', path: '/bookings/:bookingId/reschedule', permission: 'workspace_member', idempotent: true },
      { method: 'POST', path: '/bookings/:bookingId/cancel', permission: 'workspace_member', idempotent: true },
      { method: 'POST', path: '/bookings/:bookingId/close', permission: 'bookings.manage', idempotent: true },
    ],
    events: {
      emits: [
        'resource.created.v1',
        'booking.confirmed.v1',
        'booking.rescheduled.v1',
        'booking.note_added.v1',
        'booking.cancelled.v1',
        'booking.closed.v1',
      ],
      consumes: ['customer.updated.v1'],
    },
  },
  ui: { notApplicable: 'No user interface exists yet; the web application starts in a later phase.' },
  policy: {
    permissions: [
      {
        key: 'bookings.read',
        description: 'Read the whole booking calendar',
        access: 'read',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'operator',
      },
      {
        key: 'bookings.manage',
        description: 'Book, reschedule, cancel and complete appointments for customers',
        access: 'write',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'operator',
      },
      {
        key: 'bookings.book_own',
        description: 'Book, reschedule and cancel own appointments as the signed-in customer',
        access: 'write',
        audience: 'customer',
        confidential: false,
        minimumStaffRole: 'owner',
      },
      {
        key: 'bookings.read_own',
        description: 'Read own appointments as the signed-in customer',
        access: 'read',
        audience: 'customer',
        confidential: false,
        minimumStaffRole: 'owner',
      },
      {
        key: 'customers.notes',
        description: 'Write and read internal notes about customers and bookings',
        access: 'write',
        audience: 'staff',
        confidential: true,
        minimumStaffRole: 'operator',
      },
      {
        key: 'operations.configure',
        description: 'Change operations settings, opening hours and bookable resources',
        access: 'write',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'manager',
      },
    ],
    defaultGrants: {
      owner: ['bookings.read', 'bookings.manage', 'customers.notes', 'operations.configure'],
      manager: ['bookings.read', 'bookings.manage', 'customers.notes', 'operations.configure'],
      shift_lead: ['bookings.read', 'bookings.manage', 'customers.notes'],
      operator: ['bookings.read', 'bookings.manage', 'customers.notes'],
      customer: ['bookings.book_own', 'bookings.read_own'],
      support_readonly: ['bookings.read'],
    },
    approvals: [],
    auditEvents: [
      'resource.created',
      'booking.confirmed',
      'booking.rescheduled',
      'booking.cancelled',
      'booking.closed',
      'booking.note_added',
    ],
    sideEffects: [],
  },
  workflow: {
    workflows: [
      {
        key: 'deliver_reminders',
        trigger: 'schedule',
        description:
          'The worker claims due reminders with a lease and delivers each in-app in its own workspace transaction, with capped exponential backoff.',
        humanReview: false,
        retries: { max: 5 },
        compensation: null,
      },
      {
        key: 'cancel_reminders_on_consent_withdrawn',
        trigger: 'event',
        description:
          'On customer.updated.v1 with reminder consent withdrawn, cancel the scheduled reminders of that customer (idempotent).',
        humanReview: false,
        retries: { max: 8 },
        compensation: null,
      },
    ],
  },
  intelligence: { notApplicable: 'No assistant tools yet; assistant access arrives through the F4 gateway.' },
  configuration: { fields: [] },
  dependencies: {
    engine: '^1.0.0',
    requires: [
      { module: 'mod.digital-catalogue', range: '^0.1.0' },
      { module: 'mod.customer-profiles', range: '^0.1.0' },
    ],
    conflicts: [],
    capabilities: {
      provides: ['capability.scheduling.reservations'],
      requires: ['capability.commerce.catalogue', 'capability.customers.profiles'],
    },
  },
  operations: {
    quotas: [],
    health: [
      {
        key: 'reminder_failures',
        description: 'reminderStatusFor lists reminders that used all attempts and are failed, visible to staff.',
      },
    ],
    resources: 'standard',
    degradation:
      'If reminder delivery fails, reminders are retried with backoff and then marked failed; bookings are unaffected. When the module is not enabled for a workspace, booking commands are refused with module_not_enabled and data is kept.',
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
      'tests/integration/f3/bookings.test.ts',
      'tests/integration/f3/isolation.test.ts',
      'tests/integration/f3/hardening.test.ts',
      'tests/integration/f3/http.test.ts',
    ],
  },
} satisfies ModuleManifestInput;
