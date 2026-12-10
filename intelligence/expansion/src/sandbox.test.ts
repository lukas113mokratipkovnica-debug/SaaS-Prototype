import { describe, expect, it } from 'vitest';
import type { SandboxRunRecord, SandboxSpec } from './index.js';
import {
  checkSandboxSpec,
  getRole,
  SANDBOX_COMMANDS,
  SandboxError,
  SandboxManager,
  StubSandboxProvider,
} from './index.js';

const REV = 'a'.repeat(40);
const spec = (over: Partial<SandboxSpec> = {}): SandboxSpec => ({
  roleId: 'coding',
  limits: { cpuMillicores: 1_000, memoryMb: 1_024, maxProcesses: 64, diskMb: 2_048, wallMs: 60_000 },
  network: { mode: 'none' },
  uid: 10_001,
  env: { NODE_ENV: 'test', CI: 'true' },
  revision: REV,
  ...over,
});

describe('checkSandboxSpec', () => {
  const coding = getRole('coding');
  it('accepts a minimal, offline, non-root spec', () => {
    expect(checkSandboxSpec(spec(), coding)).toEqual([]);
  });
  it('refuses root, oversized limits, a wall time beyond the role and a bad revision', () => {
    expect(checkSandboxSpec(spec({ uid: 0 }), coding)).toContain('root_user');
    expect(checkSandboxSpec(spec({ limits: { ...spec().limits, memoryMb: 100_000 } }), coding)).toContain(
      'limits_out_of_range',
    );
    expect(checkSandboxSpec(spec({ limits: { ...spec().limits, wallMs: 1_000_000 } }), coding)).toContain(
      'limits_out_of_range',
    );
    expect(checkSandboxSpec(spec({ revision: 'main' }), coding)).toContain('invalid_revision');
  });
  it('keeps network off unless the role allows the reviewed registry', () => {
    expect(checkSandboxSpec(spec({ network: { mode: 'allowlist', hosts: ['registry.npmjs.org'] } }), coding)).toContain(
      'network_not_allowed',
    );
    const dep = getRole('dependency');
    expect(
      checkSandboxSpec(
        spec({
          roleId: 'dependency',
          limits: { ...spec().limits, wallMs: 60_000 },
          network: { mode: 'allowlist', hosts: ['registry.npmjs.org'] },
        }),
        dep,
      ),
    ).toEqual([]);
    expect(
      checkSandboxSpec(spec({ roleId: 'dependency', network: { mode: 'allowlist', hosts: ['evil.example'] } }), dep),
    ).toContain('host_not_reviewed');
  });
  it('refuses secrets in the environment by name or by value', () => {
    expect(checkSandboxSpec(spec({ env: { GITHUB_TOKEN: 'x' } }), coding)).toContain('secret_in_environment');
    expect(checkSandboxSpec(spec({ env: { DATABASE_URL: 'x' } }), coding)).toContain('secret_in_environment');
    expect(checkSandboxSpec(spec({ env: { TARGET: 'postgres://u:p@h/db' } }), coding)).toContain(
      'secret_in_environment',
    );
    expect(checkSandboxSpec(spec({ env: { 'bad key': 'x' } }), coding)).toContain('invalid_environment');
  });
});

describe('SandboxManager', () => {
  function setup(script?: ConstructorParameters<typeof StubSandboxProvider>[0], max = 2) {
    let clock = 0;
    let n = 0;
    const records: SandboxRunRecord[] = [];
    const provider = new StubSandboxProvider(script);
    const manager = new SandboxManager(
      provider,
      (r) => {
        records.push(r);
        return Promise.resolve();
      },
      { maxConcurrent: max, requireIsolation: false, now: () => clock, newId: () => `sb-${String((n += 1))}` },
    );
    return { manager, provider, records, advance: (ms: number) => (clock += ms) };
  }
  const coding = getRole('coding');

  it('runs only commands from the table that the agent may use, and records each run', async () => {
    const { manager, provider, records } = setup((_p, args) => (args.includes('verify') ? { exitCode: 1 } : {}));
    const h = await manager.open(spec(), coding, ['read_repository', 'run_tests']);
    expect((await manager.run(h.id, 'build')).outcome).toBe('succeeded');
    expect((await manager.run(h.id, 'verify')).outcome).toBe('failed');
    await expect(manager.run(h.id, 'dependency_audit')).rejects.toMatchObject({ code: 'command_not_allowed' });
    expect(provider.executed).toEqual(['pnpm run build', 'pnpm run verify']);
    expect(records.map((r) => r.outcome)).toEqual(['succeeded', 'failed', 'refused']);
    expect(new Set(Object.values(SANDBOX_COMMANDS).map((c) => c.program as string))).toEqual(new Set(['pnpm']));
  });

  it('a narrowed configuration cannot run what its role could', async () => {
    const { manager } = setup();
    const h = await manager.open(spec(), coding, ['read_repository']);
    await expect(manager.run(h.id, 'verify')).rejects.toMatchObject({ code: 'command_not_allowed' });
  });

  it('bounds concurrency, records refused specs and reaps expired sandboxes', async () => {
    const { manager, provider, records, advance } = setup(undefined, 2);
    await manager.open(spec(), coding, coding.capabilities);
    await manager.open(spec(), coding, coding.capabilities);
    await expect(manager.open(spec(), coding, coding.capabilities)).rejects.toMatchObject({ code: 'capacity_reached' });
    await expect(manager.open(spec({ uid: 0 }), coding, coding.capabilities)).rejects.toBeInstanceOf(SandboxError);
    expect(records.at(-1)).toMatchObject({ outcome: 'refused', reason: 'spec: root_user' });
    advance(59_999);
    expect(await manager.reapExpired()).toBe(0);
    advance(1);
    expect(await manager.reapExpired()).toBe(2);
    expect(manager.active).toBe(0);
    expect(provider.destroyed).toEqual(['sb-1', 'sb-2']);
    expect(records.filter((r) => r.outcome === 'reaped')).toHaveLength(2);
  });

  it('records limit hits and provider errors, and refuses the stub where isolation is required', async () => {
    const { manager } = setup((_p, args) =>
      args.includes('build') ? { exitCode: 137, limitHit: 'memory' } : new Error('crash'),
    );
    const h = await manager.open(spec(), coding, coding.capabilities);
    expect(await manager.run(h.id, 'build')).toMatchObject({ outcome: 'limit_hit', limitHit: 'memory' });
    expect(await manager.run(h.id, 'verify')).toMatchObject({ outcome: 'provider_error' });
    expect(
      () =>
        new SandboxManager(new StubSandboxProvider(), () => Promise.resolve(), {
          maxConcurrent: 1,
          requireIsolation: true,
          now: () => 0,
          newId: () => 'x',
        }),
    ).toThrow(SandboxError);
  });
});
