// F2 module registry (ADR-0020 §3), tested against the real database: the registration pipeline,
// immutability and forward-only status in the database, and the read-only runtime role.
// The registry is shared, so every id carries a per-run tag.
// Requires a bootstrapped and migrated PostgreSQL (see docs/HANDOFF.md). Fails, never skips, without it.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { withContext } from '@saas/db';
import { EXAMPLE_MANIFEST, EXAMPLE_TEMPLATE, validateManifest } from '@saas/module-sdk';
import type { CatalogStatus } from '@saas/module-sdk';
import { loadRegistry, RegistrySyncError, syncRegistry, TAXONOMY_ROOTS } from '@saas/modules';
import { afterAll, describe, expect, it } from 'vitest';

try {
  process.loadEnvFile('.env');
} catch {
  // CI provides variables through the job environment.
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(`${name} is not set: integration tests need a bootstrapped PostgreSQL (docs/HANDOFF.md).`);
  return value;
}

const runtime = new pg.Pool({ connectionString: requireEnv('DATABASE_URL'), max: 2 });
const migrator = new pg.Pool({ connectionString: requireEnv('DATABASE_MIGRATION_URL'), max: 2 });

afterAll(async () => {
  await runtime.end();
  await migrator.end();
});

const tag = randomBytes(4).toString('hex');
const capability = `capability.it${tag}`;
const industry = `industry.it${tag}`;
const taxonomy = [
  ...TAXONOMY_ROOTS,
  {
    key: capability,
    kind: 'capability' as const,
    label: 'Test capability',
    description: 'Integration test capability.',
  },
  { key: industry, kind: 'industry' as const, label: 'Test industry', description: 'Integration test industry.' },
];

interface ModuleSpec {
  id: string;
  name?: string;
  status?: CatalogStatus;
  category?: string;
  requires?: { module: string; range: string }[];
}

/** A valid SDK manifest, derived from the documented example and changed by `spec`. */
function moduleManifest(spec: ModuleSpec): unknown {
  const base = structuredClone(EXAMPLE_MANIFEST);
  const status = spec.status ?? 'proposed';
  const evidenced = status !== 'proposed' && status !== 'in_development';
  return {
    ...base,
    identity: {
      ...base.identity,
      id: spec.id,
      name: spec.name ?? spec.id,
      category: spec.category ?? capability,
      industries: ['*'],
      status,
    },
    dependencies: {
      ...base.dependencies,
      requires: spec.requires ?? [],
      conflicts: [],
      capabilities: { provides: [capability], requires: [] },
    },
    governance: {
      ...base.governance,
      securityReview: status === 'available' ? 'passed' : 'none',
      testEvidence: evidenced ? ['tests/integration/registry.test.ts'] : [],
    },
  };
}

function templateInput(id: string, modules: string[]): unknown {
  return {
    ...EXAMPLE_TEMPLATE,
    id,
    version: '0.1.0',
    name: id,
    industries: [industry],
    status: 'proposed',
    modules: modules.map((module) => ({ module, range: '^0.1.0', config: {} })),
    roleProfiles: [{ key: 'owner', role: 'owner', label: 'Owner' }],
    assistantProfiles: [],
    navigation: [],
  };
}

function sync(modules: unknown[], templates: unknown[] = []) {
  return withContext(migrator, {}, (tx) => syncRegistry(tx, { taxonomy, modules, templates }, 'local'));
}

describe('module registry pipeline', () => {
  const base = `mod.it${tag}-base`;
  const dependent = `mod.it${tag}-dep`;
  const template = `tpl.it${tag}`;

  it('registers a dependency chain and a template, and a second identical run changes nothing', async () => {
    const first = await sync(
      [moduleManifest({ id: base }), moduleManifest({ id: dependent, requires: [{ module: base, range: '^0.1.0' }] })],
      [templateInput(template, [base, dependent])],
    );
    expect(first.releaseId).not.toBeNull();
    expect(first.inserted.moduleVersions).toEqual([`${base}@0.1.0`, `${dependent}@0.1.0`]);
    expect(first.inserted.templateVersions).toEqual([`${template}@0.1.0`]);

    const second = await sync(
      [moduleManifest({ id: base }), moduleManifest({ id: dependent, requires: [{ module: base, range: '^0.1.0' }] })],
      [templateInput(template, [base, dependent])],
    );
    expect(second).toMatchObject({ releaseId: null, unchanged: 3 });
  });

  it('refuses a changed manifest for a registered version and a status that moves back', async () => {
    const id = `mod.it${tag}-stable`;
    await sync([moduleManifest({ id, status: 'available' })]);

    await expect(sync([moduleManifest({ id, name: 'Renamed', status: 'available' })])).rejects.toThrow(
      /registered versions are immutable/,
    );
    await expect(sync([moduleManifest({ id, status: 'tested' })])).rejects.toThrow(/moves forward only/);
  });

  it('refuses unknown references, and nothing is written when one item is refused', async () => {
    const orphan = `mod.it${tag}-orphan`;
    const error = await sync([
      moduleManifest({ id: orphan, requires: [{ module: `mod.it${tag}-absent`, range: '^1.0.0' }] }),
    ]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RegistrySyncError);
    expect((error as RegistrySyncError).issues.join('\n')).toMatch(/is not registered/);

    await expect(
      sync([moduleManifest({ id: `mod.it${tag}-lost`, category: 'capability.not-in-taxonomy' })]),
    ).rejects.toThrow(/is not in the taxonomy/);

    const { rows } = await runtime.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM app.module_versions WHERE module_id = ANY($1)',
      [[orphan, `mod.it${tag}-lost`]],
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('makes registered versions immutable and undeletable, even for the owner role', async () => {
    const id = `mod.it${tag}-owned`;
    await sync([moduleManifest({ id })]);
    await expect(
      migrator.query(`UPDATE app.module_versions SET name = 'changed' WHERE module_id = $1`, [id]),
    ).rejects.toThrow(/immutable/);
    await expect(migrator.query('DELETE FROM app.module_versions WHERE module_id = $1', [id])).rejects.toThrow(
      /never deleted/,
    );
  });

  it('lets app_runtime read the registry and write none of it', async () => {
    const { rows } = await runtime.query<{ n: number }>('SELECT count(*)::int AS n FROM app.module_versions');
    expect(rows[0]?.n).toBeGreaterThan(0);

    await expect(
      runtime.query(
        `INSERT INTO app.taxonomy_nodes (key, kind, label, description, introduced_in)
         VALUES ('capability.rogue', 'capability', 'x', 'x', gen_random_uuid())`,
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(runtime.query(`UPDATE app.module_versions SET status = 'retired'`)).rejects.toMatchObject({
      code: '42501',
    });
    await expect(runtime.query('DELETE FROM app.modules')).rejects.toMatchObject({ code: '42501' });
  });

  it('reads registered rows back as valid SDK manifests', async () => {
    const snapshot = await withContext(runtime, {}, (tx) => loadRegistry(tx));
    const found = snapshot.modules.find((m) => m.identity.id === base && m.identity.version === '0.1.0');
    expect(found).toBeDefined();
    expect(found?.identity.status).toBe('proposed');
    expect(validateManifest(found).ok).toBe(true);
    expect(snapshot.templates.some((t) => t.id === template)).toBe(true);
  });
});
