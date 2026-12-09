/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-assignment --
   The negative cases edit untyped copies of the example on purpose: invalid input is the point. */
import { describe, expect, it } from 'vitest';
import { effectiveConfig, parseOverrides, upgradeOverrides, ConfigFieldsSchema } from './config.js';
import { EXAMPLE_MANIFEST, EXAMPLE_TEMPLATE } from './example.js';
import { manifestJsonSchema, templateJsonSchema } from './json-schema.js';
import { defineModule, ENGINE_VERSION, validateManifest } from './manifest.js';
import { compareVersions, highestSatisfying, isRange, isVersion, satisfies } from './semver.js';
import { validateTemplate } from './template.js';

type Mutable = Record<string, any>;

/** A deep copy of the example manifest, changed by `edit`, validated. */
function withChange(edit: (m: Mutable) => void) {
  const m = structuredClone(EXAMPLE_MANIFEST) as Mutable;
  edit(m);
  const result = validateManifest(m);
  return result.ok ? [] : result.issues;
}

describe('module manifest', () => {
  it('accepts the documented example and freezes it', () => {
    expect(validateManifest(EXAMPLE_MANIFEST)).toMatchObject({ ok: true });
    const manifest = defineModule(EXAMPLE_MANIFEST);
    expect(Object.isFrozen(manifest)).toBe(true);
    expect(manifest.configuration.fields[0]).toMatchObject({ key: 'lead_time', overridable: true });
  });

  it('refuses unknown fields and a missing section', () => {
    expect(withChange((m) => (m.identity.color = 'red'))).not.toEqual([]);
    expect(withChange((m) => delete m.workflow)).not.toEqual([]);
    expect(() => defineModule({ ...EXAMPLE_MANIFEST, manifestVersion: 2 } as never)).toThrow(/invalid module manifest/);
  });

  it('refuses malformed identifiers', () => {
    expect(withChange((m) => (m.identity.id = 'orders'))).not.toEqual([]);
    expect(withChange((m) => (m.identity.version = '1.0'))).not.toEqual([]);
    expect(withChange((m) => (m.api.events.emits = ['reminder_sent']))).not.toEqual([]);
    expect(withChange((m) => (m.data.tables[0].name = 'public.reminders'))).not.toEqual([]);
  });

  it('requires every permission reference to be declared', () => {
    expect(withChange((m) => (m.api.routes[0].permission = 'reminders.export'))).toEqual([
      'api.routes.0.permission: permission reminders.export is not declared in policy.permissions',
    ]);
    expect(withChange((m) => (m.ui.views[0].permission = 'orders.read'))).toHaveLength(1);
    expect(withChange((m) => m.policy.defaultGrants.owner.push('orders.read'))).toEqual([
      'policy.defaultGrants.owner: permission orders.read is not declared',
    ]);
    expect(withChange((m) => m.policy.permissions.push(m.policy.permissions[0]))).toContain(
      'policy.permissions: duplicate permission reminders.read',
    );
  });

  it('enforces role ceilings on requested grants', () => {
    // Below the minimum staff role.
    expect(withChange((m) => m.policy.defaultGrants.operator.push('reminders.manage'))).toEqual([
      'policy.defaultGrants.operator: operator may not hold reminders.manage: below the minimum role shift_lead',
    ]);
    // Customers never hold staff permissions.
    expect(withChange((m) => (m.policy.defaultGrants.customer = ['reminders.read']))).toHaveLength(1);
    // Support access is read-only and never confidential.
    expect(withChange((m) => m.policy.defaultGrants.support_readonly.push('reminders.manage'))).toHaveLength(1);
    expect(withChange((m) => (m.policy.permissions[0].confidential = true))).toHaveLength(1);
    // Service identities follow the same read-only rule.
    expect(withChange((m) => (m.policy.defaultGrants.service_agent = ['reminders.manage']))).toHaveLength(1);
    // Unknown and platform roles cannot be granted by a module.
    expect(withChange((m) => (m.policy.defaultGrants.platform_admin = ['reminders.read']))).toEqual([
      'policy.defaultGrants.platform_admin: unknown role platform_admin',
    ]);
  });

  it('allows customer permissions only for customers', () => {
    const issues = withChange((m) => {
      m.policy.permissions.push({
        key: 'reminders.own',
        description: 'See my own reminders.',
        access: 'read',
        audience: 'customer',
        confidential: false,
        minimumStaffRole: 'owner',
      });
      m.policy.defaultGrants.customer = ['reminders.own'];
    });
    expect(issues).toEqual([]);
    expect(
      withChange((m) => {
        m.policy.permissions.push({ ...m.policy.permissions[0], key: 'reminders.own', audience: 'customer' });
        m.policy.defaultGrants.owner.push('reminders.own');
      }),
    ).toHaveLength(1);
  });

  it('requires idempotent writes and valid state machines', () => {
    expect(withChange((m) => (m.api.routes[1].idempotent = false))).toEqual([
      'api.routes.1: write routes must accept an Idempotency-Key',
    ]);
    expect(
      withChange((m) => m.domain.stateMachines[0].transitions.push({ from: 'sent', to: 'planned', action: 'x' })),
    ).toEqual(['domain.stateMachines.0.transitions.5: transition out of a terminal state']);
    expect(withChange((m) => (m.domain.stateMachines[0].initial = 'draft'))).toHaveLength(1);
  });

  it('checks dependencies and the engine range', () => {
    expect(withChange((m) => (m.dependencies.engine = '^2.0.0'))).toEqual([
      `dependencies.engine: engine ${ENGINE_VERSION} does not satisfy ^2.0.0`,
    ]);
    expect(withChange((m) => m.dependencies.requires.push({ module: m.identity.id, range: '^0.1.0' }))).toEqual([
      'dependencies.requires: a module cannot require itself',
    ]);
    expect(withChange((m) => (m.dependencies.conflicts = [{ module: 'mod.booking', reason: 'x' }]))).toHaveLength(1);
    expect(withChange((m) => (m.dependencies.requires[0].range = '*'))).not.toEqual([]);
  });

  it('requires evidence for the catalog status and controls for regulated modules', () => {
    expect(withChange((m) => (m.identity.status = 'tested'))).toEqual([
      'governance.testEvidence: status tested needs test evidence',
    ]);
    expect(
      withChange((m) => {
        m.identity.status = 'available';
        m.governance.testEvidence = ['modules/appointment-reminders/src/service.test.ts'];
      }),
    ).toEqual(['governance.securityReview: available needs a passed security review']);
    expect(withChange((m) => (m.governance.risk = 'regulated'))).toEqual([
      'governance.sensitiveActivation: regulated modules need confirmed activation',
      'governance.complianceReview: regulated modules need a compliance review',
    ]);
  });

  it('keeps secrets out of configuration', () => {
    expect(
      withChange((m) =>
        m.configuration.fields.push({ key: 'api_key', type: 'string', description: 'x', default: '', maxLength: 10 }),
      ),
    ).not.toEqual([]);
  });

  it('exports a JSON Schema generated from the same source', () => {
    const schema = manifestJsonSchema();
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(Object.keys(schema.properties as object)).toEqual([
      'manifestVersion',
      'identity',
      'domain',
      'data',
      'api',
      'ui',
      'policy',
      'workflow',
      'intelligence',
      'configuration',
      'dependencies',
      'operations',
      'governance',
    ]);
    expect(templateJsonSchema().type).toBe('object');
  });
});

describe('semantic versions', () => {
  it('accepts only the supported grammar', () => {
    expect(['1.0.0', '0.1.0-beta.1'].every(isVersion)).toBe(true);
    expect(['1.0', 'v1.0.0', '01.0.0', '1.0.0+build'].some(isVersion)).toBe(false);
    expect(['1.2.3', '^1.2.3', '~1.2.3', '>=1.0.0 <2.0.0'].every(isRange)).toBe(true);
    expect(['*', '1.x', '^1', '1.0.0 || 2.0.0', '>=1.0.0 <2.0.0 <3.0.0', ''].some(isRange)).toBe(false);
  });

  it('resolves ranges like npm', () => {
    expect(satisfies('1.4.0', '^1.2.3')).toBe(true);
    expect(satisfies('2.0.0', '^1.2.3')).toBe(false);
    expect(satisfies('0.2.0', '^0.1.0')).toBe(false);
    expect(compareVersions('1.0.0-beta', '1.0.0')).toBeLessThan(0);
    expect(highestSatisfying(['1.0.0', '1.3.0', '2.0.0'], ['^1.0.0', '>=1.1.0 <3.0.0'])).toBe('1.3.0');
    expect(highestSatisfying(['1.0.0'], ['^2.0.0'])).toBeNull();
  });
});

describe('configuration', () => {
  const fields = ConfigFieldsSchema.parse(EXAMPLE_MANIFEST.configuration.fields);

  it('validates overrides strictly and applies them over defaults', () => {
    expect(parseOverrides(fields, { lead_time: 60 })).toEqual({ ok: true, value: { lead_time: 60 } });
    expect(parseOverrides(fields, { lead_time: 5 }).ok).toBe(false);
    expect(parseOverrides(fields, { lead_tme: 60 }).ok).toBe(false);
    expect(parseOverrides(fields, { channel: 'fax' }).ok).toBe(false);
    expect(effectiveConfig(fields, { lead_time: 60 })).toEqual({ lead_time: 60, channel: 'email' });
  });

  it('never drops or rewrites an override silently on upgrade', () => {
    const next = ConfigFieldsSchema.parse([
      { ...EXAMPLE_MANIFEST.configuration.fields[0], min: 120 },
      { key: 'quiet_hours', type: 'boolean', description: 'x', default: false },
    ]);
    expect(upgradeOverrides(next, { lead_time: 60, channel: 'sms' })).toEqual({
      kept: {},
      removed: ['channel'],
      conflicts: [{ key: 'lead_time', reason: 'value not accepted by the new version' }],
    });
  });
});

describe('industry template', () => {
  function templateIssues(edit: (t: Mutable) => void) {
    const t = structuredClone(EXAMPLE_TEMPLATE) as Mutable;
    edit(t);
    const result = validateTemplate(t);
    return result.ok ? [] : result.issues;
  }

  it('accepts the documented example', () => {
    expect(templateIssues(() => undefined)).toEqual([]);
  });

  it('refuses references outside the template, unknown roles and bad settings', () => {
    expect(templateIssues((t) => (t.navigation = [{ module: 'mod.orders', key: 'orders' }]))).toEqual([
      'navigation.0.module: mod.orders is not part of the template',
    ]);
    expect(templateIssues((t) => (t.assistantProfiles[0].modules = ['mod.orders']))).toHaveLength(1);
    expect(templateIssues((t) => (t.roleProfiles = [{ key: 'boss', role: 'platform_admin', label: 'Boss' }]))).toEqual([
      'roleProfiles.0.role: unknown role platform_admin',
      'roleProfiles: a template needs an owner profile',
    ]);
    expect(templateIssues((t) => (t.settings.timeZone = 'Mars/Olympus'))).toHaveLength(1);
    expect(templateIssues((t) => t.modules.push(t.modules[0]))).toEqual(['modules: duplicate module mod.booking']);
  });
});
