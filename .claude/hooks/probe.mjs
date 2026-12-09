#!/usr/bin/env node
// Print the guard decision for commands or file calls WITHOUT running them. For reviewers and
// read-only agents testing the policy. Arguments may be base64-encoded (prefix "b64:") so that the
// probe invocation itself does not trip the guard.
//
//   node .claude/hooks/probe.mjs [--read-only] [--agent=<type>] [--branch=<name>] [--file=<Tool>] <input>...
//
// With --file=<Tool> each input is a path (Read, Write, Edit, Grep, Glob); otherwise a Bash command.
import { evaluateBash, evaluateFileTool } from './lib/policy.mjs';

const options = { readOnly: false, agentType: undefined, currentBranch: null, fileTool: undefined };
const inputs = [];
for (const arg of process.argv.slice(2)) {
  if (arg === '--read-only') options.readOnly = true;
  else if (arg.startsWith('--agent=')) options.agentType = arg.slice('--agent='.length);
  else if (arg.startsWith('--branch=')) options.currentBranch = arg.slice('--branch='.length);
  else if (arg.startsWith('--file=')) options.fileTool = arg.slice('--file='.length);
  else inputs.push(arg.startsWith('b64:') ? Buffer.from(arg.slice(4), 'base64').toString('utf8') : arg);
}
if (inputs.length === 0) {
  console.error('usage: probe.mjs [--read-only] [--agent=<type>] [--branch=<name>] [--file=<Tool>] <input>...');
  process.exit(2);
}
for (const input of inputs) {
  const started = performance.now();
  const result = options.fileTool
    ? evaluateFileTool(
        options.fileTool,
        { file_path: input, path: input, content: 'x' },
        { agentType: options.agentType },
      )
    : evaluateBash(input, {
        readOnly: options.readOnly,
        agentType: options.agentType,
        currentBranch: options.currentBranch,
      });
  const ms = (performance.now() - started).toFixed(1);
  console.log(JSON.stringify({ input: input.length > 200 ? `${input.slice(0, 200)}…` : input, ms, ...result }));
}
