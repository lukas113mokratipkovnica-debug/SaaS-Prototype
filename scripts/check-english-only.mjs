#!/usr/bin/env node
// Scan every tracked file for content that contradicts the English-only policy (Amendment V2.2).
// Exit 0 when clean, 1 with a list of findings otherwise. Usage: pnpm run check:language
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { scanFiles } from './lib/english-only.mjs';

const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\0')
  .filter(Boolean);
const files = [];
for (const path of tracked) {
  try {
    files.push({ path, content: readFileSync(path, 'utf8') });
  } catch {
    // Deleted in the working tree, or not readable as text: nothing to check.
  }
}
const findings = scanFiles(files);
for (const f of findings) console.error(`${f.path}:${String(f.line)} [${f.rule}] ${f.text}`);
console.log(
  findings.length === 0
    ? `english-only check: ${String(files.length)} files, no findings`
    : `english-only check: ${String(findings.length)} finding(s)`,
);
process.exit(findings.length === 0 ? 0 : 1);
