#!/usr/bin/env node
// PreToolUse hook for the Bash tool. Reads the hook JSON from stdin and denies
// destructive, history-rewriting, secret-exposing or production-targeted commands.
// Usage: node guard-bash.mjs [--read-only]
// Fail-closed: malformed input blocks the call (exit 2).
import { evaluateBash, evaluateBashReadOnly } from './lib/policy.mjs';

const readOnly = process.argv.includes('--read-only');

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (raw += chunk));
process.stdin.on('end', () => {
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    process.stderr.write('guard-bash: could not parse hook input; blocking (fail closed).\n');
    process.exit(2);
  }
  const command = input?.tool_input?.command ?? '';
  const result = readOnly ? evaluateBashReadOnly(command) : evaluateBash(command);
  if (result.decision === 'deny') {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: `[guard-bash:${result.rule}] ${result.reason}`,
        },
      }),
    );
  }
  process.exit(0);
});
