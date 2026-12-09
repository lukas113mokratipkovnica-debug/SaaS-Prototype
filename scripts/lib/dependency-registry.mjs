// Dependency registry check (Amendment V2.3, ADR-0021): every direct third-party dependency of every
// workspace package is an exact version pin and has a row in a docs/INTEGRATIONS.md table that names
// the package and that version in separate cells. Workspace links (`workspace:`) are first-party.

const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

/** @param {{ path: string, json: Record<string, unknown> }[]} manifests */
export function collectDependencies(manifests) {
  const deps = [];
  for (const { path, json } of manifests) {
    for (const field of FIELDS) {
      const entries = json[field];
      if (entries === null || typeof entries !== 'object') continue;
      for (const [name, spec] of Object.entries(entries)) {
        if (typeof spec === 'string' && spec.startsWith('workspace:')) continue;
        deps.push({ path, field, name, spec: String(spec) });
      }
    }
  }
  return deps;
}

/** Cells of every markdown table row, with surrounding backticks removed. */
export function tableRows(markdown) {
  return markdown
    .split('\n')
    .filter((line) => /^\s*\|/.test(line) && !/^\s*\|[\s:|-]+\|\s*$/.test(line))
    .map((line) =>
      line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim().replace(/^`(.*)`$/, '$1')),
    );
}

/**
 * @param {ReturnType<typeof collectDependencies>} deps
 * @param {string} integrations contents of docs/INTEGRATIONS.md
 */
export function checkDependencies(deps, integrations) {
  const rows = tableRows(integrations);
  const findings = [];
  for (const d of deps) {
    if (!EXACT.test(d.spec)) {
      findings.push({ ...d, rule: 'exact-pin', message: `${d.name}@${d.spec} is not an exact version pin` });
      continue;
    }
    const recorded = rows.some((cells) => cells.includes(d.name) && cells.includes(d.spec));
    if (!recorded) {
      findings.push({
        ...d,
        rule: 'unrecorded',
        message: `${d.name}@${d.spec} has no docs/INTEGRATIONS.md table row with this name and version`,
      });
    }
  }
  return findings;
}
