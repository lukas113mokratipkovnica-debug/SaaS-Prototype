#!/usr/bin/env node
// Assembly-first dependency check (Amendment V2.3, ADR-0021): every direct dependency of every
// package.json in the repository is pinned exactly and recorded in docs/INTEGRATIONS.md.
// Exit 0 when clean, 1 with findings. Usage: pnpm run check:deps
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { checkDependencies, collectDependencies } from './lib/dependency-registry.mjs';

const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\0')
  .filter((p) => p === 'package.json' || p.endsWith('/package.json'));
const manifests = paths.map((path) => ({ path, json: JSON.parse(readFileSync(path, 'utf8')) }));
const deps = collectDependencies(manifests);
const findings = checkDependencies(deps, readFileSync('docs/INTEGRATIONS.md', 'utf8'));
for (const f of findings) console.error(`${f.path} ${f.field} [${f.rule}] ${f.message}`);
console.log(
  findings.length === 0
    ? `dependency check: ${String(manifests.length)} manifests, ${String(deps.length)} direct dependencies, all pinned and recorded`
    : `dependency check: ${String(findings.length)} finding(s)`,
);
process.exit(findings.length === 0 ? 0 : 1);
