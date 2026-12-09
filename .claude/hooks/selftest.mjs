#!/usr/bin/env node
// Dependency-free self-test for the guard hooks: policy cases plus the stdin/stdout
// protocol of each entry script. Exit 0 = all cases pass.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { evaluateBash, evaluateBashReadOnly, evaluateFile } from './lib/policy.mjs';
import { bashCases, readOnlyCases, fileCases } from './lib/cases.mjs';

const here = dirname(fileURLToPath(import.meta.url));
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

for (const [cmd, decision, rule] of bashCases) check(`bash: ${cmd}`, evaluateBash(cmd), decision, rule);
for (const [cmd, decision, rule] of readOnlyCases)
  check(`read-only: ${cmd}`, evaluateBashReadOnly(cmd), decision, rule);
for (const [tool, path, content, decision, rule] of fileCases)
  check(`file: ${tool} ${path}`, evaluateFile(tool, path, content), decision, rule);

function runHook(script, args, input) {
  return spawnSync(process.execPath, [join(here, script), ...args], { input, encoding: 'utf8' });
}
function protocol(label, script, args, input, expect) {
  total += 1;
  const r = runHook(script, args, input);
  const decision = r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'allow';
  const ok = expect === 'fail-closed' ? r.status === 2 : r.status === 0 && decision === expect;
  if (!ok) {
    failures += 1;
    console.error(`FAIL protocol ${label}: status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
  }
}
protocol(
  'bash deny',
  'guard-bash.mjs',
  [],
  JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push --force' } }),
  'deny',
);
protocol(
  'bash allow',
  'guard-bash.mjs',
  [],
  JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' } }),
  'allow',
);
protocol(
  'bash read-only deny',
  'guard-bash.mjs',
  ['--read-only'],
  JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'pnpm install' } }),
  'deny',
);
protocol('bash malformed', 'guard-bash.mjs', [], 'not json', 'fail-closed');
protocol(
  'files deny',
  'guard-files.mjs',
  [],
  JSON.stringify({ tool_name: 'Read', tool_input: { file_path: '.env' } }),
  'deny',
);
protocol(
  'files ask',
  'guard-files.mjs',
  [],
  JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: '.github/workflows/ci.yml', new_string: 'x' } }),
  'ask',
);
protocol(
  'files multiedit secret',
  'guard-files.mjs',
  [],
  JSON.stringify({
    tool_name: 'MultiEdit',
    tool_input: { file_path: 'a.ts', edits: [{ new_string: 'ghp_' + 'a'.repeat(36) }] },
  }),
  'deny',
);
protocol('files malformed', 'guard-files.mjs', [], '{', 'fail-closed');

console.log(`hook selftest: ${total - failures}/${total} passed`);
process.exit(failures === 0 ? 0 : 1);
