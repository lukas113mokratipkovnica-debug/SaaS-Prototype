// Type-aware lint resolves a workspace package that tests import through the project references of
// `tsconfig.tooling.json`: a referenced project is read from its sources, so lint works on a clean
// checkout before any build. A package that tests import without a direct reference resolves to
// its `dist` types, which do not exist before `pnpm run build`, and lint then fails with "error"
// typed values. This test keeps every imported workspace package referenced directly.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';

interface ProjectReferences {
  references?: { path: string }[];
}

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const projectDir = (path: string) => posix.normalize(path).replace(/^\.\//, '');

function workspacePackages(): Map<string, string> {
  const byName = new Map<string, string>();
  for (const { path } of (readJson('tsconfig.json') as ProjectReferences).references ?? []) {
    const dir = projectDir(path);
    if (dir.endsWith('.json')) continue;
    byName.set((readJson(posix.join(dir, 'package.json')) as { name: string }).name, dir);
  }
  return byName;
}

function packagesImportedByTests(): Set<string> {
  const files = execFileSync('git', ['ls-files', '-z', 'tests/*.ts', 'tests/**/*.ts'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  const imported = new Set<string>();
  for (const file of files) {
    for (const match of readFileSync(file, 'utf8').matchAll(/from '(@saas\/[a-z0-9-]+)'/g))
      imported.add(match[1] ?? '');
  }
  return imported;
}

describe('tsconfig.tooling.json project references', () => {
  it('reference every workspace package that tests import', () => {
    const packages = workspacePackages();
    const referenced = new Set(
      ((readJson('tsconfig.tooling.json') as ProjectReferences).references ?? []).map(({ path }) => projectDir(path)),
    );
    const imported = [...packagesImportedByTests()].sort();
    expect(imported.length).toBeGreaterThan(0);
    const unknown = imported.filter((name) => !packages.has(name));
    expect(unknown, 'imported packages missing from tsconfig.json references').toEqual([]);
    const missing = imported.filter((name) => !referenced.has(packages.get(name) ?? ''));
    expect(missing, 'add these package directories to tsconfig.tooling.json references').toEqual([]);
  });
});
