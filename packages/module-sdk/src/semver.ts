import semver from 'semver';

/**
 * Semantic versions (MAJOR.MINOR.PATCH with an optional pre-release) and ranges, through the
 * canonical `semver` package (docs/INTEGRATIONS.md). Build metadata is not accepted, so two
 * distinct registered versions can never compare as equal.
 */
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** Range syntax accepted in manifests and templates: `1.2.3`, `^1.2.3`, `~1.2.3`, `>=1.2.3 <2.0.0`. */
const RANGE_PART =
  /^(?:\^|~|>=|<=|>|<|=)?(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function isVersion(value: string): boolean {
  return VERSION.test(value) && semver.valid(value) === value;
}

export function isRange(value: string): boolean {
  const parts = value.trim().split(/\s+/);
  if (value !== value.trim() || parts.length === 0 || parts.length > 2) return false;
  return parts.every((p) => RANGE_PART.test(p)) && semver.validRange(value) !== null;
}

/** Pre-release versions satisfy a range only when the range names the same release line. */
export function satisfies(version: string, range: string): boolean {
  return isVersion(version) && isRange(range) && semver.satisfies(version, range);
}

export function compareVersions(a: string, b: string): number {
  return semver.compare(a, b);
}

/** The highest of `versions` that satisfies every range, or null. */
export function highestSatisfying(versions: readonly string[], ranges: readonly string[]): string | null {
  const candidates = versions.filter((v) => ranges.every((r) => satisfies(v, r)));
  if (candidates.length === 0) return null;
  return [...candidates].sort(compareVersions).at(-1) ?? null;
}

export function majorOf(version: string): number {
  return semver.major(version);
}
