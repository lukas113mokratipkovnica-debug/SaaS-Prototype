import { canonicalJson, sha256Hex } from './canonical.js';
import type { Capability, EngineeringRole } from './roles.js';

/**
 * Sandbox integration (F7-02). A provider-neutral contract: the platform describes a sandbox
 * (limits, network, user, environment), the provider enforces it, and the manager bounds how many
 * run, removes the ones left behind, and records every execution. Agents never send command text:
 * they name a command from a closed table, so there is no shell, SQL or URL tool. Which runtime
 * enforces the isolation (gVisor, a container runtime) is a deployment decision behind this
 * interface; the stub provider below is a TEST DOUBLE and isolates nothing.
 */

export interface SandboxLimits {
  cpuMillicores: number;
  memoryMb: number;
  maxProcesses: number;
  diskMb: number;
  wallMs: number;
}

/** Hard ceilings no spec may exceed. */
export const SANDBOX_CEILINGS: SandboxLimits = {
  cpuMillicores: 4_000,
  memoryMb: 8_192,
  maxProcesses: 256,
  diskMb: 20_480,
  wallMs: 1_800_000,
};

/** Reviewed hosts a sandbox may reach when its role allows network at all (package registries only). */
export const REVIEWED_HOSTS = ['registry.npmjs.org'] as const;

export interface SandboxSpec {
  roleId: string;
  limits: SandboxLimits;
  network: { mode: 'none' } | { mode: 'allowlist'; hosts: string[] };
  /** Numeric user id inside the sandbox; 0 (root) is refused. */
  uid: number;
  /** Plain configuration only; anything that looks like a credential is refused. */
  env: Record<string, string>;
  /** Source revision checked out into a fresh, temporary workspace. */
  revision: string;
}

/** Commands an agent can ask for, by id. Program and arguments are fixed here, never by the agent. */
export const SANDBOX_COMMANDS = {
  install: { program: 'pnpm', args: ['install', '--frozen-lockfile'], capability: 'run_tests' },
  build: { program: 'pnpm', args: ['run', 'build'], capability: 'run_tests' },
  verify: { program: 'pnpm', args: ['run', 'verify'], capability: 'run_tests' },
  integration_tests: { program: 'pnpm', args: ['run', 'test:integration'], capability: 'run_tests' },
  dependency_audit: { program: 'pnpm', args: ['run', 'audit:deps'], capability: 'run_security_scans' },
  dependency_registry: { program: 'pnpm', args: ['run', 'check:deps'], capability: 'inspect_dependencies' },
  language_check: { program: 'pnpm', args: ['run', 'check:language'], capability: 'write_documentation' },
} as const satisfies Record<string, { program: string; args: readonly string[]; capability: Capability }>;
export type SandboxCommandId = keyof typeof SANDBOX_COMMANDS;

const SECRET_KEY =
  /(SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|CREDENTIAL|API_?KEY|ACCESS_?KEY|DATABASE_URL|_DSN$|SESSION|COOKIE|AUTH)/i;
const SECRET_VALUE =
  /(-----BEGIN|postgres(?:ql)?:\/\/|mysql:\/\/|mongodb(?:\+srv)?:\/\/|\b(?:sk|pk|rk)_(?:live|test)_|\bghp_|\bxox[abp]-|AKIA[0-9A-Z]{16})/;

export type SpecProblem =
  | 'limits_out_of_range'
  | 'root_user'
  | 'network_not_allowed'
  | 'host_not_reviewed'
  | 'secret_in_environment'
  | 'invalid_environment'
  | 'invalid_revision';

/** Check a spec against its role and the ceilings. Returns every problem, empty when valid. */
export function checkSandboxSpec(spec: SandboxSpec, role: EngineeringRole): SpecProblem[] {
  const problems: SpecProblem[] = [];
  const keys = Object.keys(SANDBOX_CEILINGS) as (keyof SandboxLimits)[];
  if (
    keys.some((k) => !Number.isInteger(spec.limits[k]) || spec.limits[k] < 1 || spec.limits[k] > SANDBOX_CEILINGS[k])
  ) {
    problems.push('limits_out_of_range');
  }
  if (spec.limits.wallMs > role.budget.maxWallMs) problems.push('limits_out_of_range');
  if (!Number.isInteger(spec.uid) || spec.uid < 1000 || spec.uid > 65_533) problems.push('root_user');
  if (spec.network.mode === 'allowlist') {
    if (role.network !== 'registry_allowlist') problems.push('network_not_allowed');
    if (
      spec.network.hosts.length === 0 ||
      spec.network.hosts.some((h) => !(REVIEWED_HOSTS as readonly string[]).includes(h))
    ) {
      problems.push('host_not_reviewed');
    }
  }
  const entries = Object.entries(spec.env);
  if (entries.length > 32 || entries.some(([k, v]) => !/^[A-Z][A-Z0-9_]{0,63}$/.test(k) || v.length > 1_000))
    problems.push('invalid_environment');
  if (entries.some(([k, v]) => SECRET_KEY.test(k) || SECRET_VALUE.test(v))) problems.push('secret_in_environment');
  if (!/^[0-9a-f]{40}$/.test(spec.revision)) problems.push('invalid_revision');
  return [...new Set(problems)];
}

export function specDigest(spec: SandboxSpec): string {
  return sha256Hex(canonicalJson(spec));
}

export interface SandboxHandle {
  id: string;
  createdAt: number;
  expiresAt: number;
}

export interface ExecResult {
  exitCode: number;
  /** Which limit stopped the command, if any. */
  limitHit: 'wall_time' | 'memory' | 'processes' | 'disk' | null;
  durationMs: number;
  /** SHA-256 of the captured output; the output itself stays with the provider's log store. */
  outputSha256: string;
}

/** What a runtime must implement. It enforces the spec; the manager decides what may run. */
export interface SandboxProvider {
  readonly name: string;
  readonly isolates: boolean;
  create(spec: SandboxSpec, id: string, now: number): Promise<SandboxHandle>;
  exec(
    handle: SandboxHandle,
    command: { program: string; args: readonly string[] },
    signal: AbortSignal,
  ): Promise<ExecResult>;
  destroy(handle: SandboxHandle): Promise<void>;
}

export interface SandboxRunRecord {
  sandboxId: string;
  roleId: string;
  commandId: SandboxCommandId | null;
  specSha256: string;
  outcome: 'succeeded' | 'failed' | 'limit_hit' | 'refused' | 'reaped' | 'provider_error';
  exitCode: number | null;
  limitHit: ExecResult['limitHit'];
  durationMs: number;
  outputSha256: string | null;
  reason: string | null;
}

export type RecordSink = (record: SandboxRunRecord) => Promise<void>;

export class SandboxError extends Error {
  constructor(
    readonly code:
      'spec_invalid' | 'capacity_reached' | 'unknown_sandbox' | 'command_not_allowed' | 'isolation_required',
    message: string,
  ) {
    super(message);
    this.name = 'SandboxError';
  }
}

interface Live {
  handle: SandboxHandle;
  spec: SandboxSpec;
  role: EngineeringRole;
  capabilities: readonly Capability[];
  specSha256: string;
}

/**
 * Bounds and records sandbox use. `requireIsolation` refuses a provider that does not isolate
 * (the stub), so the stub can never be configured where real isolation is required.
 */
export class SandboxManager {
  private readonly live = new Map<string, Live>();

  constructor(
    private readonly provider: SandboxProvider,
    private readonly sink: RecordSink,
    private readonly options: {
      maxConcurrent: number;
      requireIsolation: boolean;
      now: () => number;
      newId: () => string;
    },
  ) {
    if (!Number.isInteger(options.maxConcurrent) || options.maxConcurrent < 1 || options.maxConcurrent > 64) {
      throw new RangeError('maxConcurrent must be 1 to 64');
    }
    if (options.requireIsolation && !provider.isolates) {
      throw new SandboxError('isolation_required', `provider ${provider.name} does not isolate`);
    }
  }

  get active(): number {
    return this.live.size;
  }

  async open(spec: SandboxSpec, role: EngineeringRole, capabilities: readonly Capability[]): Promise<SandboxHandle> {
    const problems = checkSandboxSpec(spec, role);
    const specSha256 = specDigest(spec);
    if (problems.length > 0) {
      await this.sink(this.record('-', role.id, null, specSha256, 'refused', null, `spec: ${problems.join(',')}`));
      throw new SandboxError('spec_invalid', problems.join(','));
    }
    if (this.live.size >= this.options.maxConcurrent) throw new SandboxError('capacity_reached', 'too many sandboxes');
    const now = this.options.now();
    const handle = await this.provider.create(spec, this.options.newId(), now);
    this.live.set(handle.id, { handle, spec, role, capabilities, specSha256 });
    return handle;
  }

  async run(sandboxId: string, commandId: SandboxCommandId): Promise<SandboxRunRecord> {
    const live = this.live.get(sandboxId);
    if (!live) throw new SandboxError('unknown_sandbox', 'no such sandbox');
    const command = SANDBOX_COMMANDS[commandId];
    if (!live.capabilities.includes(command.capability) || !live.role.capabilities.includes(command.capability)) {
      const refused = this.record(
        sandboxId,
        live.role.id,
        commandId,
        live.specSha256,
        'refused',
        null,
        `capability ${command.capability}`,
      );
      await this.sink(refused);
      throw new SandboxError('command_not_allowed', `the agent lacks ${command.capability}`);
    }
    const remaining = live.handle.expiresAt - this.options.now();
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        controller.abort();
      },
      Math.max(remaining, 0),
    );
    let record: SandboxRunRecord;
    try {
      const result = await this.provider.exec(
        live.handle,
        { program: command.program, args: command.args },
        controller.signal,
      );
      const outcome = result.limitHit !== null ? 'limit_hit' : result.exitCode === 0 ? 'succeeded' : 'failed';
      record = {
        ...this.record(sandboxId, live.role.id, commandId, live.specSha256, outcome, result.exitCode, null),
        limitHit: result.limitHit,
        durationMs: result.durationMs,
        outputSha256: result.outputSha256,
      };
    } catch {
      record = this.record(
        sandboxId,
        live.role.id,
        commandId,
        live.specSha256,
        'provider_error',
        null,
        'provider failed',
      );
    } finally {
      clearTimeout(timer);
    }
    await this.sink(record);
    return record;
  }

  async close(sandboxId: string): Promise<void> {
    const live = this.live.get(sandboxId);
    if (!live) return;
    this.live.delete(sandboxId);
    await this.provider.destroy(live.handle);
  }

  /** Destroy every sandbox past its deadline (crashed callers, lost workers). Returns how many. */
  async reapExpired(): Promise<number> {
    const now = this.options.now();
    let reaped = 0;
    for (const [id, live] of [...this.live]) {
      if (live.handle.expiresAt > now) continue;
      this.live.delete(id);
      await this.provider.destroy(live.handle).catch(() => undefined);
      await this.sink(this.record(id, live.role.id, null, live.specSha256, 'reaped', null, 'deadline passed'));
      reaped += 1;
    }
    return reaped;
  }

  private record(
    sandboxId: string,
    roleId: string,
    commandId: SandboxCommandId | null,
    specSha256: string,
    outcome: SandboxRunRecord['outcome'],
    exitCode: number | null,
    reason: string | null,
  ): SandboxRunRecord {
    return {
      sandboxId,
      roleId,
      commandId,
      specSha256,
      outcome,
      exitCode,
      limitHit: null,
      durationMs: 0,
      outputSha256: null,
      reason,
    };
  }
}

/**
 * TEST DOUBLE. Isolates nothing and runs nothing: it answers each command from a script. Use it in
 * tests and local development only; `requireIsolation` refuses it.
 */
export class StubSandboxProvider implements SandboxProvider {
  readonly name = 'stub (TEST DOUBLE, no isolation)';
  readonly isolates = false;
  readonly destroyed: string[] = [];
  readonly executed: string[] = [];

  constructor(
    private readonly script: (program: string, args: readonly string[]) => Partial<ExecResult> | Error = () => ({}),
  ) {}

  create(spec: SandboxSpec, id: string, now: number): Promise<SandboxHandle> {
    return Promise.resolve({ id, createdAt: now, expiresAt: now + spec.limits.wallMs });
  }

  exec(_handle: SandboxHandle, command: { program: string; args: readonly string[] }): Promise<ExecResult> {
    this.executed.push([command.program, ...command.args].join(' '));
    const out = this.script(command.program, command.args);
    if (out instanceof Error) return Promise.reject(out);
    return Promise.resolve({ exitCode: 0, limitHit: null, durationMs: 1, outputSha256: '0'.repeat(64), ...out });
  }

  destroy(handle: SandboxHandle): Promise<void> {
    this.destroyed.push(handle.id);
    return Promise.resolve();
  }
}
