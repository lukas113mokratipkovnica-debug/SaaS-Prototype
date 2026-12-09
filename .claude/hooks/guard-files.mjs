#!/usr/bin/env node
// PreToolUse hook for Read/Write/Edit/MultiEdit/NotebookEdit.
// Denies access to secret files and secret-looking content; asks a human to
// confirm edits to security-sensitive paths. Fail-closed on malformed input.
import { evaluateFile } from './lib/policy.mjs';

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (raw += chunk));
process.stdin.on('end', () => {
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    process.stderr.write('guard-files: could not parse hook input; blocking (fail closed).\n');
    process.exit(2);
  }
  const tool = input?.tool_name ?? '';
  const ti = input?.tool_input ?? {};
  const filePath = ti.file_path ?? ti.notebook_path ?? ti.path ?? '';
  const content = [
    ti.content,
    ti.new_string,
    ti.new_source,
    ...(Array.isArray(ti.edits) ? ti.edits.map((e) => e?.new_string) : []),
  ]
    .filter((v) => typeof v === 'string')
    .join('\n');
  const result = evaluateFile(tool, filePath, content);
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
});
