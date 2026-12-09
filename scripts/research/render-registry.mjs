#!/usr/bin/env node
// Render docs/research/upstream-candidates.json as a Markdown registry.
// Usage: node scripts/research/render-registry.mjs > docs/research/upstream-registry.md
import { readFileSync } from 'node:fs';

const data = JSON.parse(readFileSync('docs/research/upstream-candidates.json', 'utf8'));
const esc = (v) => String(v ?? '—').replaceAll('|', '\\|');
const commercial = (lic) => {
  if (/UNVERIFIED/.test(lic)) return 'UNVERIFIED — legal review';
  if (/commercial|enterprise/i.test(lic)) return 'open-core — check edition/ee paths';
  if (/AGPL|^GPL|LGPL|MPL|source-available|BUSL|SSPL|Elastic|Sustainable|FSL|CC-BY/.test(lic))
    return 'restricted — legal review';
  return 'permissive (verify NOTICE/attribution)';
};

const lines = [
  '# Upstream candidate registry (generated)',
  '',
  `Generated: ${data.generated_at} by \`scripts/research/collect-upstream.mjs\`; rendered by \`scripts/research/render-registry.mjs\`. Do not edit by hand.`,
  '',
  `Method: ${data.method}`,
  '',
  'License = heuristic classification of the root license file only; sub-directories (e.g. `ee/`), dependencies and model weights can carry other terms. "Maintenance": active ≤ 90 days since last commit on the default branch, slowing ≤ 365, stale > 365.',
  '',
  '## Repositories',
  '',
  '| Repository | Category | Spec | Mode | Decision | License (root file) | Commercial use | Maintenance | Last commit | Latest tag | HEAD | Note |',
  '|---|---|---|---|---|---|---|---|---|---|---|---|',
];
for (const r of data.repos) {
  lines.push(
    `| [${esc(r.repo)}](${r.url}) | ${esc(r.category)} | ${esc(r.spec)} | ${esc(r.mode)} | ${esc(r.decision)} | ${esc(r.license_detected)} | ${esc(commercial(r.license_detected ?? 'UNVERIFIED'))} | ${esc(r.maintenance)} | ${esc(r.last_commit_date?.slice(0, 10))} | ${esc(r.latest_semver_tag)} | ${esc(r.head_sha?.slice(0, 12))} | ${esc(r.note)} |`,
  );
}
lines.push(
  '',
  '## Models (Hugging Face API)',
  '',
  '| Model | Tier | Use | Exists | License tag | Gated | Parameters | Revision | Last modified |',
  '|---|---|---|---|---|---|---|---|---|',
);
for (const m of data.models) {
  const params = m.safetensors_params ? `${(m.safetensors_params / 1e9).toFixed(2)} B` : '—';
  lines.push(
    `| [${esc(m.id)}](${m.url}) | ${esc(m.tier)} | ${esc(m.use)} | ${m.exists ? 'yes' : `NO (HTTP ${m.http_status})`} | ${esc(m.license_tag)} | ${esc(m.gated)} | ${params} | ${esc(m.revision_sha?.slice(0, 12))} | ${esc(m.last_modified?.slice(0, 10))} |`,
  );
}
process.stdout.write(`${lines.join('\n')}\n`);
