import type { ModuleManifestInput } from '@saas/module-sdk';

/**
 * Module SDK manifest draft of Voice (#04). The statements are derived from the engine in
 * `intelligence/voice` (ports, bounded turn, typed failures, no storage). What the engine does not
 * do yet (providers, routes, consent, events) is declared absent, never promised.
 */
export const MANIFEST = {
  manifestVersion: 1,
  identity: {
    id: 'mod.voice',
    version: '0.1.0',
    name: 'Voice',
    owner: 'Platform team',
    category: 'capability.communication.voice',
    kind: 'adapter',
    industries: ['*'],
    provenance: { origin: 'first_party', package: '@saas/mod-voice', path: 'modules/voice' },
    status: 'in_development',
  },
  domain: {
    purpose:
      'Spoken conversation with a workspace assistant for any kind of business: a verified user speaks, the platform assistant answers through the gateway, and the answer is spoken back phrase by phrase. The module turns speech into a message and an answer into speech; it decides and does nothing else.',
    entities: [
      {
        name: 'Voice turn',
        description:
          'One listen, answer and speak round. It is not stored: only lengths and counts leave the engine as events.',
        sourceOfTruth: false,
      },
    ],
    invariants: [
      'Workspace and user come from the verified session, never from audio or transcript text.',
      'A transcript is at most 2000 characters and a spoken answer at most 4000 characters by default; longer input is refused and longer output is cut.',
      'The microphone is not read while the answer is spoken (half-duplex).',
      'At most 12 phrases wait for playback; a slow speaker slows the answer stream instead of growing memory.',
      'Aborting stops listening, the assistant stream and playback.',
      'A failed turn ends with one typed reason (empty or too long transcript, speech input, assistant, speech output or empty answer failure).',
      'A session stops after 5 consecutive failed turns or on an exit phrase supplied for the workspace language.',
      'Transcript and answer text are never put into events, audit records or logs; only lengths, counts and typed reasons.',
    ],
    stateMachines: [],
    money: 'none',
    time: 'none',
    units: [],
  },
  data: { tables: [], migrations: [] },
  api: { routes: [], events: { emits: [], consumes: [] } },
  ui: { notApplicable: 'No user interface exists yet; browser capture and playback are a later slice.' },
  policy: {
    permissions: [
      {
        key: 'voice.use',
        description: 'Hold a spoken conversation with the workspace assistant',
        access: 'write',
        audience: 'staff',
        confidential: true,
        minimumStaffRole: 'operator',
      },
    ],
    defaultGrants: {
      owner: ['voice.use'],
      manager: ['voice.use'],
      shift_lead: ['voice.use'],
      operator: ['voice.use'],
    },
    approvals: [],
    auditEvents: [],
    sideEffects: [],
  },
  workflow: { notApplicable: 'A turn runs in one request; there is no background workflow.' },
  intelligence: {
    notApplicable:
      'The module registers no assistant tools. The assistant that answers is the platform assistant, reached through the gateway, tool registry and policy guard.',
  },
  configuration: { fields: [] },
  dependencies: {
    engine: '^1.0.0',
    requires: [],
    conflicts: [],
    capabilities: { provides: ['capability.communication.voice'], requires: [] },
  },
  operations: {
    quotas: [],
    health: [
      {
        key: 'turn_failures',
        description:
          'The engine emits a typed failed event for every failed turn; counting them into a health report is not built yet.',
      },
    ],
    resources: 'standard',
    degradation:
      'When the module is not enabled for a workspace voice requests are refused; nothing is stored, so there is no data to keep. A speech provider failure ends the turn with a typed reason.',
    upgrade: {
      strategy: 'additive',
      notes: 'No data of its own; a changed manifest is a new version.',
    },
    runbook: 'docs/plans/voice/PLAN.md',
  },
  governance: {
    license: 'UNLICENSED',
    risk: 'high',
    complianceReview: 'required',
    sensitiveActivation: true,
    securityReview: 'requested',
    testEvidence: ['modules/voice/src/manifest.test.ts'],
  },
} satisfies ModuleManifestInput;
