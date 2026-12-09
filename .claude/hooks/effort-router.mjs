#!/usr/bin/env node
// UserPromptSubmit hook: rate the prompt (lib/effort.mjs) and, when the session effort does not
// fit, tell Claude to load the matching effort skill first. Advisory only: it never blocks a
// prompt, and any error leaves the turn untouched. Disable with TASK_EFFORT_ROUTER=off.
import { routeEffort } from './lib/effort.mjs';

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

try {
  if (process.env.TASK_EFFORT_ROUTER === 'off') process.exit(0);
  const input = JSON.parse(await readStdin());
  const current = input?.effort?.level ?? process.env.CLAUDE_EFFORT;
  const route = routeEffort(input?.prompt, current);
  if (route.skill !== null) {
    const target = route.skill === 'effort-max' ? 'max' : 'medium';
    const context =
      `Task-effort router: this request rates as ${target} effort (score ${String(route.score)}: ` +
      `${route.reasons.join(', ')}; session effort: ${String(current ?? 'unknown')}). ` +
      `Before anything else, invoke the \`${route.skill}\` skill with the Skill tool, then do the task. ` +
      'If the rating is clearly wrong for this request, skip the skill and say so in one line.';
    process.stdout.write(
      JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: context } }),
    );
  }
} catch {
  // Advisory hook: never block or alter a prompt because of its own failure.
}
process.exit(0);
