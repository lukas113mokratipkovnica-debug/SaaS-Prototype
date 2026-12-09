#!/usr/bin/env node
// Dependency-free self-test for the guard hooks: policy cases plus the stdin/stdout protocol of
// each entry script. Exit 0 = all cases pass.
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateBash, evaluateBashReadOnly, evaluateFile, evaluateFileTool } from './lib/policy.mjs';
import { CASE_OPTIONS, agentBashCases, agentFileCases, bashCases, fileCases, readOnlyCases } from './lib/cases.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const projectDir = resolve(here, '..', '..');
let failures = 0;
let total = 0;

function check(label, got, decision, rule) {
  total += 1;
  const ok = got.decision === decision && (rule === undefined || got.rule === rule);
  if (!ok) {
    failures += 1;
    console.error(
      `FAIL ${label}: expected ${decision}${rule ? `/${rule}` : ''}, got ${got.decision}${got.rule ? `/${got.rule}` : ''}`,
    );
  }
}

for (const [cmd, decision, rule] of bashCases) check(`bash: ${cmd}`, evaluateBash(cmd, CASE_OPTIONS), decision, rule);
for (const [cmd, decision, rule] of readOnlyCases)
  check(`read-only: ${cmd}`, evaluateBashReadOnly(cmd, CASE_OPTIONS), decision, rule);
for (const [tool, path, content, decision, rule] of fileCases)
  check(`file: ${tool} ${path}`, evaluateFile(tool, path, content, CASE_OPTIONS), decision, rule);
for (const [agentType, tool, path, decision, rule] of agentFileCases)
  check(
    `agent file: ${agentType} ${tool} ${path}`,
    evaluateFileTool(tool, { file_path: path, content: 'x' }, { ...CASE_OPTIONS, agentType }),
    decision,
    rule,
  );
for (const [agentType, cmd, decision, rule] of agentBashCases)
  check(`agent bash: ${agentType} ${cmd}`, evaluateBash(cmd, { ...CASE_OPTIONS, agentType }), decision, rule);
check('bash: non-string command', evaluateBash(42), 'deny', 'invalid-input');

function protocol(label, script, args, input, expect) {
  total += 1;
  const r = spawnSync(process.execPath, [join(here, script), ...args], { input, encoding: 'utf8', timeout: 10_000 });
  let decision = 'allow';
  try {
    if (r.stdout) decision = JSON.parse(r.stdout).hookSpecificOutput.permissionDecision;
  } catch {
    decision = 'unparseable-output';
  }
  const ok = expect === 'fail-closed' ? r.status === 2 : r.status === 0 && decision === expect;
  if (!ok) {
    failures += 1;
    console.error(`FAIL protocol ${label}: status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
  }
}
const hookInput = (toolName, toolInput, extra = {}) =>
  JSON.stringify({ tool_name: toolName, tool_input: toolInput, cwd: projectDir, ...extra });

protocol('bash deny', 'guard-bash.mjs', [], hookInput('Bash', { command: 'git push --force' }), 'deny');
protocol('bash ask', 'guard-bash.mjs', [], hookInput('Bash', { command: 'git push origin feature/x' }), 'ask');
protocol('bash allow', 'guard-bash.mjs', [], hookInput('Bash', { command: 'git status' }), 'allow');
protocol(
  'bash read-only flag',
  'guard-bash.mjs',
  ['--read-only'],
  hookInput('Bash', { command: 'pnpm install' }),
  'deny',
);
protocol(
  'bash read-only agent',
  'guard-bash.mjs',
  [],
  hookInput('Bash', { command: 'git commit -m x' }, { agent_id: 'a1', agent_type: 'security-auditor' }),
  'deny',
);
protocol('bash non-string command', 'guard-bash.mjs', [], hookInput('Bash', { command: ['rm', '-rf', '/'] }), 'deny');
protocol('bash malformed', 'guard-bash.mjs', [], 'not json', 'fail-closed');
protocol('files deny', 'guard-files.mjs', [], hookInput('Read', { file_path: '.env' }), 'deny');
protocol('files grep secret', 'guard-files.mjs', [], hookInput('Grep', { pattern: 'x', path: '.env' }), 'deny');
protocol(
  'files ask',
  'guard-files.mjs',
  [],
  hookInput('Edit', { file_path: '.github/workflows/ci.yml', new_string: 'x' }),
  'ask',
);
protocol(
  'files multiedit secret',
  'guard-files.mjs',
  [],
  hookInput('MultiEdit', { file_path: 'a.ts', edits: [{ new_string: 'ghp_' + 'a'.repeat(36) }] }),
  'deny',
);
protocol(
  'files agent scope',
  'guard-files.mjs',
  [],
  hookInput('Write', { file_path: 'src/a.ts', content: 'x' }, { agent_id: 'a1', agent_type: 'research-engineer' }),
  'deny',
);
protocol('files missing path', 'guard-files.mjs', [], hookInput('Write', { content: 'x' }), 'deny');
protocol('files malformed', 'guard-files.mjs', [], '{', 'fail-closed');

console.log(`hook selftest: ${total - failures}/${total} passed`);
process.exit(failures === 0 ? 0 : 1);
