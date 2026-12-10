#!/usr/bin/env node
// PreToolUse hook for the Bash tool. Reads the hook JSON from stdin, judges the command with
// lib/policy.mjs and answers deny or ask through hookSpecificOutput. Allowed commands produce no
// output, so the normal permission rules still apply.
// Usage: node guard-bash.mjs [--read-only]
// Fail closed: malformed input or any internal error blocks the call (exit 2).
import { spawnSync } from 'node:child_process';
import { evaluateBash } from './lib/policy.mjs';

const forceReadOnly = process.argv.includes('--read-only');

/** Current branch of the repository at `cwd`, or null when unknown or detached. */
function currentBranch(cwd) {
  const r = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, encoding: 'utf8', timeout: 2000 });
  const name = r.status === 0 ? r.stdout.trim() : '';
  return name && name !== 'HEAD' ? name : null;
}

function fail(message) {
  process.stderr.write(`guard-bash: ${message}; blocking (fail closed).\n`);
  process.exit(2);
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (raw += chunk));
process.stdin.on('end', () => {
  try {
    let input;
    try {
      input = JSON.parse(raw);
    } catch {
      fail('could not parse hook input');
    }
    const cwd = typeof input?.cwd === 'string' && input.cwd !== '' ? input.cwd : process.cwd();
    const agentType = typeof input?.agent_type === 'string' ? input.agent_type : undefined;
    const result = evaluateBash(input?.tool_input?.command, {
      cwd,
      agentType,
      readOnly: forceReadOnly,
      currentBranch: currentBranch(cwd),
    });
    if (result.decision !== 'allow') {
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: result.decision,
            permissionDecisionReason: `[guard-bash:${result.rule}] ${result.reason}`,
          },
        }),
      );
    }
    process.exit(0);
  } catch (error) {
    fail(`internal error (${error instanceof Error ? error.message : String(error)})`);
  }
});
