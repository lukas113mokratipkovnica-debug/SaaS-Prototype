// Public policy API shared by the PreToolUse guard hooks. No dependencies: hooks must run before
// `pnpm install`. These rules are defense in depth, NOT the security boundary: branch protection,
// CI, least-privilege credentials and human review are. Shell commands are judged per simple
// command on argv from a quote-aware parser (shell.mjs), never by regexes over the raw line.

import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { ALLOW, ask, deny, excerpt } from './common.mjs';
import { DEFAULT_PROJECT_DIR, MAX_COMMAND_LENGTH, evaluateScript, makeContext } from './bash.mjs';
import { globMatch, isSecretPath, protectedLabel, relativeInside } from './paths.mjs';

/** Agents whose Bash is limited to the read-only allowlist and who may not write files. */
export const READ_ONLY_AGENTS = new Set(['security-auditor', 'principal-architect', 'Explore', 'Plan']);

/** Project-relative write scopes for agents that may only touch part of the tree. */
const AGENT_WRITE_SCOPES = {
  'research-engineer': (rel) => rel.startsWith('docs/') || rel.startsWith('scripts/research/'),
  'qa-engineer': (rel) =>
    rel.startsWith('tests/') ||
    rel.startsWith('packages/testing/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel) ||
    rel === 'docs/TEST_REPORT.md',
};

/**
 * Write-scope predicate for an agent type, or null when the agent is not scoped.
 * Scoped agents may also write temporary files under /tmp.
 */
export function agentWriteScope(agentType, projectDir = DEFAULT_PROJECT_DIR) {
  if (!agentType) return null;
  if (READ_ONLY_AGENTS.has(agentType)) return () => false;
  const scope = AGENT_WRITE_SCOPES[/** @type {keyof typeof AGENT_WRITE_SCOPES} */ (agentType)];
  if (!scope) return null;
  return (abs) => {
    const rel = relativeInside(projectDir, abs);
    if (rel === null) return abs.startsWith('/tmp/');
    return rel !== '' && scope(rel);
  };
}

/** @param {Record<string, unknown>} options */
function finish(decision, readOnly) {
  if (readOnly && decision.decision === 'ask')
    return deny(decision.rule, `Read-only agent (no human approvals): ${decision.reason}`);
  return decision;
}

/**
 * Evaluate a Bash command.
 * @param {unknown} command
 * @param {Parameters<typeof makeContext>[0] & { agentType?: string }} [options]
 */
export function evaluateBash(command, options = {}) {
  const readOnly = Boolean(options.readOnly) || READ_ONLY_AGENTS.has(options.agentType ?? '');
  if (typeof command !== 'string')
    return deny('invalid-input', 'The command is not a string; refusing to evaluate it.');
  if (command.trim() === '') return ALLOW;
  if (command.length > MAX_COMMAND_LENGTH)
    return finish(
      ask('command-too-long', `The command is ${command.length} characters long; too long to check.`),
      readOnly,
    );
  const ctx = makeContext({
    ...options,
    readOnly,
    writeScope: options.writeScope ?? agentWriteScope(options.agentType, options.projectDir ?? DEFAULT_PROJECT_DIR),
  });
  return finish(evaluateScript(command, ctx), readOnly);
}

/** Evaluate a Bash command for a read-only agent (allowlist). */
export function evaluateBashReadOnly(command, options = {}) {
  return evaluateBash(command, { ...options, readOnly: true });
}

const SECRET_CONTENT_PATTERNS = [
  { id: 'private-key', re: /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY( BLOCK)?-----/ },
  { id: 'aws-access-key', re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'github-token', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b/ },
  { id: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { id: 'openai-key', re: /\bsk-(proj-)?[A-Za-z0-9]{32,}\b/ },
  { id: 'stripe-live-key', re: /\b(sk|rk)_live_[A-Za-z0-9]{16,}\b/ },
  { id: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  {
    id: 'url-credentials',
    re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:(?!\$\{|<|\*\*\*|changeme|password@|\[)[^\s@/]{8,}@[^\s]+/i,
  },
];

/** Return ids of secret-looking patterns found in content. */
export function findSecrets(content) {
  if (typeof content !== 'string' || content.length === 0) return [];
  return SECRET_CONTENT_PATTERNS.filter((p) => p.re.test(content)).map((p) => p.id);
}

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** Real path of `abs`, resolving symlinks of the deepest existing ancestor. */
function realPath(abs) {
  let probe = abs;
  const rest = [];
  for (let i = 0; i < 64; i++) {
    try {
      return join(realpathSync(probe), ...rest.reverse());
    } catch {
      const parent = dirname(probe);
      if (parent === probe) return abs;
      rest.push(basename(probe));
      probe = parent;
    }
  }
  return abs;
}

/**
 * Evaluate a file tool call (Read, Write, Edit, MultiEdit, NotebookEdit, Grep, Glob).
 * @param {string} tool
 * @param {Record<string, unknown>} input tool_input as sent by Claude Code
 * @param {{ cwd?: string, projectDir?: string, home?: string, agentType?: string, resolveRealPath?: boolean }} [options]
 */
export function evaluateFileTool(tool, input, options = {}) {
  const projectDir = options.projectDir ?? DEFAULT_PROJECT_DIR;
  const cwd = options.cwd ?? process.cwd();
  const home = options.home ?? process.env.HOME ?? '';
  const ti = input && typeof input === 'object' ? input : {};
  const rawPath = ti.file_path ?? ti.notebook_path ?? ti.path ?? (tool === 'Grep' || tool === 'Glob' ? cwd : undefined);
  if (typeof rawPath !== 'string' || rawPath === '') return deny('invalid-input', `${tool}: missing or invalid path.`);
  const expanded = rawPath === '~' || rawPath.startsWith('~/') ? home + rawPath.slice(1) : rawPath;
  const abs = resolve(cwd, expanded.replace(/\\/g, '/'));
  const real = options.resolveRealPath === false ? abs : realPath(abs);
  for (const p of [abs, real]) {
    if (isSecretPath(p))
      return deny(
        'secret-file',
        `Access to secret material (${excerpt(p, 60)}) is blocked. Use .env.example for variable names only.`,
      );
  }
  if (tool === 'Grep' && typeof ti.glob === 'string') {
    const samples = [
      '.env',
      '.env.local',
      '.envrc',
      '.pgpass',
      '.netrc',
      'id_rsa',
      'id_ed25519',
      'server.key',
      'cert.pem',
      'credentials',
    ];
    const last = ti.glob.split('/').pop() ?? '';
    if (samples.some((s) => globMatch(last.replace(/^\*\*$/, '*'), s, true) && last !== '*' && last !== '**'))
      return deny('secret-file', `Grep glob ${excerpt(ti.glob, 40)} would search secret files.`);
  }
  if (!WRITE_TOOLS.has(tool)) return ALLOW;
  const content = [
    ti.content,
    ti.new_string,
    ti.new_source,
    ...(Array.isArray(ti.edits) ? ti.edits.map((e) => e?.new_string) : []),
  ]
    .filter((v) => typeof v === 'string')
    .join('\n');
  const secrets = findSecrets(content);
  if (secrets.length > 0)
    return deny(
      'secret-content',
      `Content looks like it contains a secret (${secrets.join(', ')}). Never commit credentials; reference a secret manager instead.`,
    );
  const scope = agentWriteScope(options.agentType, projectDir);
  if (scope && !(scope(abs) && scope(real)))
    return deny('agent-scope', `Agent ${options.agentType} may not write ${excerpt(abs, 60)}.`);
  for (const p of [abs, real]) {
    const label = protectedLabel(p, projectDir, home);
    if (label)
      return ask('security-sensitive', `${label} controls the security posture. A human must confirm this change.`);
  }
  return ALLOW;
}

/** Backward-compatible wrapper: evaluateFile(tool, path, content). */
export function evaluateFile(tool, filePath, content, options = {}) {
  const input =
    tool === 'NotebookEdit' ? { notebook_path: filePath, new_source: content } : { file_path: filePath, content };
  return evaluateFileTool(tool, input, options);
}
