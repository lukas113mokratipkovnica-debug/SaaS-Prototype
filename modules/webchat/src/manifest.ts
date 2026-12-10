import type { ModuleManifestInput } from '@saas/module-sdk';

/**
 * Module SDK manifest of Web Chat (#01, ADR-0020). Every statement is derived from this package's
 * code (`index.ts`) and `database/migrations`. The manifest REQUESTS grants; the role table in
 * `@saas/module-kernel` (MODULE_ROLE_PERMISSIONS) still decides at runtime until the registry
 * takes over (a unit test in `@saas/module-catalog` keeps both equal).
 */
export const MANIFEST = {
  manifestVersion: 1,
  identity: {
    id: 'mod.web-chat',
    version: '0.1.0',
    name: 'Web Chat',
    owner: 'Platform team',
    category: 'capability.communication.web-chat',
    kind: 'horizontal',
    industries: ['*'],
    provenance: { origin: 'first_party', package: '@saas/mod-webchat', path: 'modules/webchat' },
    status: 'tested',
  },
  domain: {
    purpose:
      'Customer chat intake and handoff to staff: a signed-in customer starts a conversation, staff take it over and answer. No model is involved; assistant answers arrive in F4 through the gateway.',
    entities: [
      {
        name: 'Conversation',
        description:
          'A customer conversation on a topic (order, booking or general) with an optional subject reference.',
        sourceOfTruth: true,
      },
      {
        name: 'Conversation message',
        description: 'One message written by the customer or by staff.',
        sourceOfTruth: true,
      },
      {
        name: 'Customer profile',
        description: 'Read through the customer module interface, never its tables.',
        sourceOfTruth: false,
      },
    ],
    invariants: [
      'A customer needs an active profile and has at most 3 open conversations; starts are serialized per customer so the limit holds under concurrency.',
      'A sender posts at most 10 messages per rolling minute in a workspace; a message is 1 to 2000 characters.',
      'A customer reads and writes only their own conversations and never sees which staff user is assigned.',
      'Staff write only in a conversation they own: answering a waiting conversation takes it over, and one owned by a colleague must be taken over explicitly first.',
      'A closed conversation accepts no messages; closing a closed conversation changes nothing.',
      'A subject reference grants nothing; staff open the order or booking under their own permissions.',
      'Message text is never copied into audit records or outbox events, only ids.',
      'Notifications to the customer or the assigned staff member are in-app rows in the same transaction; no external message is sent.',
    ],
    stateMachines: [
      {
        entity: 'Conversation',
        states: ['waiting_for_staff', 'assigned', 'closed'],
        initial: 'waiting_for_staff',
        terminal: ['closed'],
        transitions: [
          { from: 'waiting_for_staff', to: 'assigned', action: 'take_over' },
          { from: 'assigned', to: 'assigned', action: 'take_over' },
          { from: 'waiting_for_staff', to: 'assigned', action: 'reply' },
          { from: 'assigned', to: 'assigned', action: 'reply' },
          { from: 'waiting_for_staff', to: 'closed', action: 'close' },
          { from: 'assigned', to: 'closed', action: 'close' },
        ],
      },
    ],
    money: 'none',
    time: 'none',
    units: [],
  },
  data: {
    tables: [
      {
        name: 'app.conversations',
        classification: 'personal',
        retention: 'Kept while the workspace exists; no retention or erasure job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
      {
        name: 'app.conversation_messages',
        classification: 'sensitive',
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
        'conversation.started.v1',
        'conversation.message_added.v1',
        'conversation.assigned.v1',
        'conversation.closed.v1',
      ],
      consumes: [],
    },
  },
  ui: { notApplicable: 'No user interface exists yet; the web application starts in a later phase.' },
  policy: {
    permissions: [
      {
        key: 'conversations.handle',
        description: 'Read the web chat inbox, take over and answer conversations',
        access: 'write',
        audience: 'staff',
        confidential: true,
        minimumStaffRole: 'operator',
      },
      {
        key: 'conversations.start_own',
        description: 'Start web chat conversations as the signed-in customer',
        access: 'write',
        audience: 'customer',
        confidential: false,
        minimumStaffRole: 'owner',
      },
      {
        key: 'conversations.read_own',
        description: 'Read and answer own web chat conversations as the signed-in customer',
        access: 'write',
        audience: 'customer',
        confidential: false,
        minimumStaffRole: 'owner',
      },
    ],
    defaultGrants: {
      owner: ['conversations.handle'],
      manager: ['conversations.handle'],
      shift_lead: ['conversations.handle'],
      operator: ['conversations.handle'],
      customer: ['conversations.start_own', 'conversations.read_own'],
    },
    approvals: [],
    auditEvents: ['conversation.started', 'conversation.message_added', 'conversation.assigned', 'conversation.closed'],
    sideEffects: [],
  },
  workflow: { notApplicable: 'Commands run synchronously in one transaction; there is no background workflow.' },
  intelligence: {
    notApplicable:
      'No assistant tools yet; assistant answers arrive in F4 through the gateway, tool registry and policy guard.',
  },
  configuration: { fields: [] },
  dependencies: {
    engine: '^1.0.0',
    requires: [{ module: 'mod.customer-profiles', range: '^0.1.0' }],
    conflicts: [],
    capabilities: {
      provides: ['capability.communication.web-chat'],
      requires: ['capability.customers.profiles'],
    },
  },
  operations: {
    quotas: [],
    health: [
      {
        key: 'waiting_conversations',
        description: 'countWaitingConversations reports conversations still waiting for a first staff answer.',
      },
    ],
    resources: 'light',
    degradation:
      'When the module is not enabled for a workspace its commands are refused with module_not_enabled; conversations are kept. Message flooding is refused with a rate-limit error.',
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
