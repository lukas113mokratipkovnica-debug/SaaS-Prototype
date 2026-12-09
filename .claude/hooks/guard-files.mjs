#!/usr/bin/env node
// PreToolUse hook for Read, Write, Edit, MultiEdit, NotebookEdit, Grep and Glob. Denies access to
// secret files and secret-looking content, enforces agent write scopes, and asks a human to confirm
// edits to security-sensitive paths. Fail closed: malformed input or any error blocks (exit 2).
import { evaluateFileTool } from './lib/policy.mjs';

function fail(message) {
  process.stderr.write(`guard-files: ${message}; blocking (fail closed).\n`);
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
    const tool = typeof input?.tool_name === 'string' ? input.tool_name : '';
    const result = evaluateFileTool(tool, input?.tool_input ?? {}, {
      cwd: typeof input?.cwd === 'string' && input.cwd !== '' ? input.cwd : process.cwd(),
      agentType: typeof input?.agent_type === 'string' ? input.agent_type : undefined,
    });
    if (result.decision !== 'allow') {
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: result.decision,
            permissionDecisionReason: `[guard-files:${result.rule}] ${result.reason}`,
          },
        }),
      );
    }
    process.exit(0);
  } catch (error) {
    fail(`internal error (${error instanceof Error ? error.message : String(error)})`);
  }
});
