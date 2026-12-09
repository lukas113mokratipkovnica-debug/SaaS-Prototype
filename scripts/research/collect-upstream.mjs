#!/usr/bin/env node
// Collect verifiable upstream metadata for the candidate registry (docs/INTEGRATIONS.md).
// Evidence sources reachable from the development environment:
//   - git ls-remote / a treeless depth-1 fetch of github.com  → HEAD SHA, last commit date, latest tag
//   - raw.githubusercontent.com                                → root LICENSE text (classified heuristically)
//   - huggingface.co/api/models                                → model existence, license tag, revision, gated flag
// It never executes upstream code and never downloads model weights.
// Usage: node scripts/research/collect-upstream.mjs > docs/research/upstream-candidates.json
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { CANDIDATE_REPOS, CANDIDATE_MODELS } from './candidates.mjs';

const run = promisify(execFile);
const GIT_TIMEOUT = 60_000;

async function git(args, cwd) {
  const { stdout } = await run('git', args, { cwd, timeout: GIT_TIMEOUT, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

function classifyLicense(text) {
  if (!text) return 'UNVERIFIED (no root license file found)';
  const t = text.slice(0, 4000);
  const checks = [
    [/GNU AFFERO GENERAL PUBLIC LICENSE/i, 'AGPL-3.0'],
    [/GNU LESSER GENERAL PUBLIC LICENSE/i, 'LGPL'],
    [/GNU GENERAL PUBLIC LICENSE\s+Version 3/i, 'GPL-3.0'],
    [/GNU GENERAL PUBLIC LICENSE\s+Version 2/i, 'GPL-2.0'],
    [/Business Source License/i, 'BUSL-1.1 (source-available)'],
    [/Server Side Public License/i, 'SSPL-1.0 (source-available)'],
    [/Elastic License/i, 'Elastic License (source-available)'],
    [/Sustainable Use License/i, 'Sustainable Use License (source-available)'],
    [/Functional Source License/i, 'FSL (source-available)'],
    [/Mozilla Public License,? (Version|v\.?) ?2\.0/i, 'MPL-2.0'],
    [/Apache License,?\s+Version 2\.0/i, 'Apache-2.0'],
    [/Permission is hereby granted, free of charge/i, 'MIT'],
    [/Redistribution and use in source and binary forms/i, 'BSD'],
    [/ISC License|Permission to use, copy, modify, and\/or distribute/i, 'ISC'],
    [/The Unlicense|This is free and unencumbered software/i, 'Unlicense'],
    [/Eclipse Public License/i, 'EPL'],
    [
      /Permission to use, copy, modify, and distribute this software and its\s+documentation for any purpose, without fee/i,
      'PostgreSQL',
    ],
    [/Attribution 4\.0 International/i, 'CC-BY-4.0 (root file; code license may differ)'],
  ];
  const found = checks.filter(([re]) => re.test(t)).map(([, id]) => id);
  const dual = /commercial license|enterprise edition|\bee\/|\/ee\b|Enterprise License/i.test(text);
  const base = found[0] ?? 'UNVERIFIED (license text not recognised)';
  return dual ? `${base} + commercial/enterprise terms referenced` : base;
}

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  return res.ok ? res.text() : null;
}

async function inspectRepo(candidate) {
  const url = `https://github.com/${candidate.repo}.git`;
  const out = { ...candidate, url: `https://github.com/${candidate.repo}` };
  try {
    const refs = await git(['ls-remote', '--symref', url, 'HEAD', 'refs/tags/*']);
    const head = refs.match(/^([0-9a-f]{40})\tHEAD$/m);
    const branch = refs.match(/^ref: refs\/heads\/(\S+)\tHEAD$/m);
    out.head_sha = head?.[1] ?? null;
    out.default_branch = branch?.[1] ?? null;
    const tags = [...refs.matchAll(/refs\/tags\/(v?\d+\.\d+(?:\.\d+)?)(?:\^\{\})?$/gm)].map((m) => m[1]);
    const uniq = [...new Set(tags)];
    uniq.sort((a, b) => {
      const pa = a.replace(/^v/, '').split('.').map(Number);
      const pb = b.replace(/^v/, '').split('.').map(Number);
      for (let i = 0; i < 3; i += 1) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
      return 0;
    });
    out.latest_semver_tag = uniq.at(-1) ?? null;
  } catch (error) {
    out.error = `ls-remote failed: ${String(error.message).split('\n')[0]}`;
    return out;
  }

  const dir = await mkdtemp(join(tmpdir(), 'upstream-'));
  try {
    await git(['init', '-q'], dir);
    await git(['fetch', '-q', '--depth=1', '--filter=tree:0', url, 'HEAD'], dir);
    out.last_commit_date = (await git(['log', '-1', '--format=%cI', 'FETCH_HEAD'], dir)).trim();
  } catch (error) {
    out.last_commit_date = null;
    out.error = `fetch failed: ${String(error.message).split('\n')[0]}`;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  const ref = out.default_branch ?? 'HEAD';
  let licenseText = null;
  for (const name of [
    'LICENSE',
    'LICENSE.md',
    'LICENSE.txt',
    'license.md',
    'license.txt',
    'license',
    'COPYING',
    'LICENCE',
    'COPYRIGHT',
    'LICENSE-MIT',
  ]) {
    licenseText = await fetchText(`https://raw.githubusercontent.com/${candidate.repo}/${ref}/${name}`);
    if (licenseText) {
      out.license_file = `https://github.com/${candidate.repo}/blob/${ref}/${name}`;
      break;
    }
  }
  out.license_detected = classifyLicense(licenseText);
  const days = out.last_commit_date ? Math.floor((Date.now() - Date.parse(out.last_commit_date)) / 86_400_000) : null;
  out.days_since_last_commit = days;
  out.maintenance = days === null ? 'UNVERIFIED' : days <= 90 ? 'active' : days <= 365 ? 'slowing' : 'stale';
  return out;
}

async function inspectModel(candidate) {
  const out = { ...candidate, url: `https://huggingface.co/${candidate.id}` };
  try {
    const res = await fetch(`https://huggingface.co/api/models/${candidate.id}`, {
      signal: AbortSignal.timeout(20_000),
    });
    out.http_status = res.status;
    if (!res.ok) {
      out.exists = false;
      return out;
    }
    const data = await res.json();
    out.exists = true;
    out.revision_sha = data.sha ?? null;
    out.last_modified = data.lastModified ?? null;
    out.gated = data.gated ?? false;
    const tag = (data.tags ?? []).find((t) => t.startsWith('license:'));
    out.license_tag = tag ? tag.slice('license:'.length) : (data.cardData?.license ?? 'UNVERIFIED');
    out.pipeline_tag = data.pipeline_tag ?? null;
    out.library_name = data.library_name ?? null;
    out.safetensors_params = data.safetensors?.total ?? null;
  } catch (error) {
    out.error = String(error.message);
  }
  return out;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next;
      next += 1;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}

const repos = await mapLimit(CANDIDATE_REPOS, 8, inspectRepo);
const models = await mapLimit(CANDIDATE_MODELS, 4, inspectModel);
process.stdout.write(
  `${JSON.stringify(
    {
      generated_at: new Date().toISOString(),
      method:
        'git ls-remote + treeless depth-1 fetch (HEAD commit date), raw root LICENSE heuristic classification, Hugging Face model API. GitHub REST API was not reachable from this environment (403 outside session scope), so archived flags, release dates and advisories are NOT included.',
      repos,
      models,
    },
    null,
    2,
  )}\n`,
);
