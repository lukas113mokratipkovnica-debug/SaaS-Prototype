// Assembly-first dependency registry (Amendment V2.3, ADR-0021): every direct dependency is an exact
// pin and is recorded, with that version, in a docs/INTEGRATIONS.md table.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkDependencies, collectDependencies, tableRows } from '../../scripts/lib/dependency-registry.mjs';

const REGISTRY = `
| Package | Version | License |
| ------- | ------- | ------- |
| \`left-pad\` | 1.3.0 | MIT |
| Summary | left-pad 2.0.0 | MIT |
`;

describe('dependency registry check', () => {
  it('skips workspace links and reads every dependency field', () => {
    const deps = collectDependencies([
      {
        path: 'a/package.json',
        json: {
          dependencies: { '@saas/core': 'workspace:*', 'left-pad': '1.3.0' },
          devDependencies: { vitest: '5.1.2' },
          peerDependencies: { react: '19.0.0' },
        },
      },
    ]);
    expect(deps.map((d) => `${d.field}:${d.name}`)).toEqual([
      'dependencies:left-pad',
      'devDependencies:vitest',
      'peerDependencies:react',
    ]);
  });

  it('accepts a recorded exact pin and parses backticked cells', () => {
    expect(tableRows(REGISTRY)).toContainEqual(['left-pad', '1.3.0', 'MIT']);
    const deps = collectDependencies([{ path: 'package.json', json: { dependencies: { 'left-pad': '1.3.0' } } }]);
    expect(checkDependencies(deps, REGISTRY)).toEqual([]);
  });

  it('rejects ranges, tags and URLs', () => {
    for (const spec of ['^1.3.0', '~1.3.0', '1.x', 'latest', '>=1.0.0', 'github:a/b', 'file:../x']) {
      const deps = collectDependencies([{ path: 'package.json', json: { dependencies: { 'left-pad': spec } } }]);
      expect(checkDependencies(deps, REGISTRY).map((f) => f.rule)).toEqual(['exact-pin']);
    }
  });

  it('rejects an unrecorded package, a different version, and a name mentioned only in prose', () => {
    const check = (name: string, spec: string) =>
      checkDependencies(collectDependencies([{ path: 'p.json', json: { dependencies: { [name]: spec } } }]), REGISTRY);
    expect(check('right-pad', '1.0.0').map((f) => f.rule)).toEqual(['unrecorded']);
    expect(check('left-pad', '1.3.1').map((f) => f.rule)).toEqual(['unrecorded']);
    // "left-pad 2.0.0" in one cell is prose, not a register row.
    expect(check('left-pad', '2.0.0').map((f) => f.rule)).toEqual(['unrecorded']);
  });

  it('finds nothing in the repository', () => {
    const manifests = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      encoding: 'utf8',
    })
      .split('\0')
      .filter((p) => p === 'package.json' || p.endsWith('/package.json'))
      .map((path) => ({ path, json: JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> }));
    expect(manifests.length).toBeGreaterThan(10);
    expect(checkDependencies(collectDependencies(manifests), readFileSync('docs/INTEGRATIONS.md', 'utf8'))).toEqual([]);
  });
});
