// Path classification shared by the Bash and file guards: secret material (never read or
// written), security-sensitive paths (a human confirms writes), disposable build output, plus
// glob and brace expansion. Matching is linear-time; no regex is ever built from input.

import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// Directories whose whole content is credentials. Dotted names count even bare (`.ssh`); plain
// names only as a path component (`secrets/x`), so the search word "secrets" is not a path.
const SECRET_DIRS_DOTTED = new Set(['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.password-store', '.azure']);
const SECRET_DIRS_PLAIN = new Set(['secrets', '.secrets']);
const SECRET_CONFIG_DIRS = new Set(['gh', 'gcloud', 'op', 'hub']);

const SECRET_FILE_RES = [
  /^\.env$/,
  /^\.env\.(?!example$|sample$|template$|defaults?$|schema$|dist$)[^/]+$/,
  /^\.envrc$/,
  /^\.(pgpass|netrc|git-credentials|npmrc|pypirc|vault-token|my\.cnf|htpasswd)$/,
  /^_netrc$/,
  /^\.?credentials(\.(json|ya?ml|csv|toml|ini))?$/,
  /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/,
  /^ssh_host_[a-z0-9]+_key$/,
  /\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx|ovpn)$/,
  /^(client_secret|service[-_]?account)[^/]*\.json$/,
  /^secrets?\.(json|ya?ml|toml|env)$/,
];

/** True when the path (absolute, relative or a bare name) names secret material. */
export function isSecretPath(p) {
  if (typeof p !== 'string' || p === '' || p.length > 4096) return false;
  const norm = p.replace(/\\/g, '/');
  if (/(^|\/)etc\/g?shadow$/.test(norm)) return true;
  const segs = norm.split('/').filter((s) => s !== '' && s !== '.');
  if (segs.length === 0) return false;
  const hasSlash = norm.includes('/');
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k] ?? '';
    if (SECRET_DIRS_DOTTED.has(s)) return true;
    if (hasSlash && SECRET_DIRS_PLAIN.has(s)) return true;
    if (k > 0 && segs[k - 1] === '.config' && SECRET_CONFIG_DIRS.has(s)) return true;
    if (s === 'environ' && segs[0] === 'proc') return true;
  }
  const last = segs[segs.length - 1] ?? '';
  return SECRET_FILE_RES.some((re) => re.test(last));
}

// eslint-disable-next-line no-control-regex -- NUL marks an unresolved command substitution.
const TOKEN_SPLIT = /[\s'"`=:,;()[\]{}<>|&@!\u0000]+/;

/** Secret paths mentioned anywhere in a word or code string (split on shell/code delimiters). */
export function secretTokens(text) {
  if (typeof text !== 'string' || text === '') return [];
  const out = [];
  // A bare `credentials` is far more often prose than a file; as a path (./credentials) it still counts.
  for (const tok of text.split(TOKEN_SPLIT)) if (tok && tok !== 'credentials' && isSecretPath(tok)) out.push(tok);
  // Value attached to a short option: -O.env, -f~/.pgpass
  if (/^-[A-Za-z]./.test(text) && !text.startsWith('--') && isSecretPath(text.slice(2))) out.push(text.slice(2));
  return out;
}

/** Path of `abs` inside `base` with forward slashes ('' for base itself), or null when outside. */
export function relativeInside(base, abs) {
  if (!base || !abs) return null;
  const rel = relative(base, abs);
  if (rel === '') return '';
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

const PROTECTED_TOP_DIRS = new Set(['.claude', '.github', '.git', '.husky', 'database', 'security', 'infra']);
const PROTECTED_FILES = new Set([
  'CLAUDE.md',
  'AGENTS.md',
  'CODEOWNERS',
  'package.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  '.npmrc',
  '.gitignore',
  '.gitattributes',
  '.node-version',
  'docs/SECURITY.md',
  'scripts/db-bootstrap.mjs',
  'scripts/dbmate.mjs',
]);
const HOME_PROTECTED_FILES = new Set([
  '.claude.json',
  '.gitconfig',
  '.bashrc',
  '.bash_profile',
  '.bash_login',
  '.profile',
  '.zshrc',
  '.zprofile',
  '.zshenv',
  '.config/git/config',
]);
const HOME_CLAUDE_ENTRIES = new Set([
  'settings.json',
  'settings.local.json',
  'CLAUDE.md',
  'hooks',
  'agents',
  'commands',
  'skills',
  'plugins',
  'rules',
  'output-styles',
]);

/**
 * Label for a path whose modification changes the security posture (agent configuration, CI,
 * dependency manifests, database roles and migrations, git internals, shell start-up files),
 * or null when it is an ordinary path.
 */
export function protectedLabel(abs, projectDir, home) {
  const rel = relativeInside(projectDir, abs);
  if (rel !== null) {
    if (rel === '') return null;
    const first = rel.split('/')[0] ?? '';
    if (PROTECTED_TOP_DIRS.has(first) || PROTECTED_FILES.has(rel)) return rel;
    return null;
  }
  const hrel = home ? relativeInside(home, abs) : null;
  if (hrel) {
    if (HOME_PROTECTED_FILES.has(hrel)) return `~/${hrel}`;
    const parts = hrel.split('/');
    if (parts[0] === '.claude' && HOME_CLAUDE_ENTRIES.has(parts[1] ?? '')) return `~/${hrel}`;
  }
  if (abs === '/etc' || abs.startsWith('/etc/')) return abs;
  return null;
}

const SYSTEM_DIRS = new Set([
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/home',
  '/lib',
  '/lib32',
  '/lib64',
  '/libx32',
  '/media',
  '/mnt',
  '/opt',
  '/proc',
  '/root',
  '/run',
  '/sbin',
  '/snap',
  '/srv',
  '/sys',
  '/usr',
  '/var',
]);

function isSameOrAncestor(a, b) {
  if (a === '/') return true;
  return a === b || b.startsWith(`${a}/`);
}

/** Deleting this path recursively would destroy the system, the home directory, the project or its history. */
export function isCatastrophicTarget(abs, projectDir, home) {
  if (abs === '/' || SYSTEM_DIRS.has(abs)) return true;
  if (projectDir && isSameOrAncestor(abs, projectDir)) return true;
  if (home && isSameOrAncestor(abs, home)) return true;
  return projectDir ? abs === join(projectDir, '.git') : false;
}

const DISPOSABLE_NAMES = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.turbo',
  '.next',
  '.nuxt',
  'out',
  '.cache',
  '.vite',
  '.vitest',
  'tmp',
  '.tmp',
  'test-results',
  'playwright-report',
  'storybook-static',
  '.parcel-cache',
]);

/** Build output, caches and temporary files: safe to delete recursively without asking. */
export function isDisposable(abs, projectDir) {
  for (const root of ['/tmp/', '/var/tmp/']) if (abs.startsWith(root) && abs.length > root.length) return true;
  const rel = relativeInside(projectDir, abs);
  if (rel === null || rel === '') return false;
  if (rel.split('/')[0] === '.git') return false;
  return rel.split('/').some((p) => DISPOSABLE_NAMES.has(p)) || rel.endsWith('.tsbuildinfo');
}

/** Absolute path for a word, or null when it depends on an unknown working directory. */
export function resolveFrom(cwd, text, home) {
  if (home && (text === '~' || text.startsWith('~/'))) return resolve(home, text.slice(2));
  if (isAbsolute(text)) return resolve(text);
  return cwd ? resolve(cwd, text) : null;
}

export function hasGlob(s) {
  return s.includes('*') || s.includes('?') || s.includes('[');
}

/** Match one bracket expression at p[start] ('['); null when it is not a valid class. */
function matchClass(p, start, ch) {
  let i = start + 1;
  let negate = false;
  if (p[i] === '!' || p[i] === '^') {
    negate = true;
    i += 1;
  }
  let matched = false;
  let first = true;
  while (i < p.length && (p[i] !== ']' || first)) {
    first = false;
    let lo = p[i] ?? '';
    if (lo === '\\' && i + 1 < p.length) {
      i += 1;
      lo = p[i] ?? '';
    }
    if (p[i + 1] === '-' && i + 2 < p.length && p[i + 2] !== ']') {
      const hi = p[i + 2] ?? '';
      if (ch >= lo && ch <= hi) matched = true;
      i += 3;
    } else {
      if (ch === lo) matched = true;
      i += 1;
    }
  }
  if (i >= p.length) return null;
  return { matched: negate ? !matched : matched, next: i + 1 };
}

/**
 * Bash-style glob match of one path segment (`*`, `?`, `[...]`). Leading dots must be matched
 * explicitly unless dotglob is on. Iterative with single-star backtracking: O(len(p) * len(s)).
 */
export function globMatch(p, s, dotglob = false) {
  if (!dotglob && s.startsWith('.') && !p.startsWith('.')) return false;
  let pi = 0;
  let si = 0;
  let starP = -1;
  let starS = -1;
  while (si < s.length) {
    if (pi < p.length) {
      const c = p[pi];
      if (c === '*') {
        starP = pi;
        pi += 1;
        starS = si;
        continue;
      }
      if (c === '?') {
        pi += 1;
        si += 1;
        continue;
      }
      if (c === '[') {
        const r = matchClass(p, pi, s[si] ?? '');
        if (r === null && s[si] === '[') {
          pi += 1;
          si += 1;
          continue;
        }
        if (r && r.matched) {
          pi = r.next;
          si += 1;
          continue;
        }
      } else {
        const escaped = c === '\\' && pi + 1 < p.length;
        const lit = escaped ? p[pi + 1] : c;
        if (lit === s[si]) {
          pi += escaped ? 2 : 1;
          si += 1;
          continue;
        }
      }
    }
    if (starP !== -1) {
      pi = starP + 1;
      starS += 1;
      si = starS;
      continue;
    }
    return false;
  }
  while (pi < p.length && p[pi] === '*') pi += 1;
  return pi === p.length;
}

/**
 * Expand a glob against the filesystem as bash does (no globstar). Returns absolute paths, or
 * null when it cannot be determined (unknown working directory, too many matches).
 * @param {(dir: string) => string[] | null} listDir
 */
export function expandGlob(text, cwd, listDir, dotglob = false, limit = 2000) {
  let bases;
  if (text.startsWith('/')) bases = ['/'];
  else if (cwd) bases = [cwd];
  else return null;
  for (const seg of text.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      bases = bases.map((b) => dirname(b));
      continue;
    }
    if (!hasGlob(seg)) {
      bases = bases.map((b) => join(b, seg));
      continue;
    }
    const next = [];
    for (const b of bases) {
      const entries = listDir(b);
      if (!entries) continue;
      for (const e of entries) {
        if (!globMatch(seg, e, dotglob)) continue;
        next.push(join(b, e));
        if (next.length > limit) return null;
      }
    }
    bases = next;
    if (bases.length === 0) return [];
  }
  return bases;
}

function expandRange(inner) {
  let m = /^(-?\d{1,6})\.\.(-?\d{1,6})(?:\.\.(-?\d{1,6}))?$/.exec(inner);
  const out = [];
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const step = Math.abs(Number(m[3] ?? 1)) || 1;
    for (let v = a; a <= b ? v <= b : v >= b; v += a <= b ? step : -step) {
      out.push(String(v));
      if (out.length > 64) return null;
    }
    return out;
  }
  m = /^([A-Za-z])\.\.([A-Za-z])$/.exec(inner);
  if (!m) return null;
  const a = (m[1] ?? '').charCodeAt(0);
  const b = (m[2] ?? '').charCodeAt(0);
  for (let v = a; a <= b ? v <= b : v >= b; v += a <= b ? 1 : -1) out.push(String.fromCharCode(v));
  return out.length > 64 ? null : out;
}

function findBrace(s, budget) {
  let from = 0;
  while (from < s.length) {
    const start = s.indexOf('{', from);
    if (start === -1) return null;
    if (s[start - 1] === '$') {
      from = start + 1;
      continue;
    }
    let depth = 0;
    let end = -1;
    const commas = [];
    for (let k = start; k < s.length; k++) {
      budget.left -= 1;
      if (budget.left < 0) return 'overflow';
      const c = s[k];
      if (c === '\\') {
        k += 1;
        continue;
      }
      if (c === '{') depth += 1;
      else if (c === '}') {
        depth -= 1;
        if (depth === 0) {
          end = k;
          break;
        }
      } else if (c === ',' && depth === 1) commas.push(k);
    }
    if (end === -1) return null;
    if (commas.length > 0) {
      const parts = [];
      let prev = start + 1;
      for (const c of commas) {
        parts.push(s.slice(prev, c));
        prev = c + 1;
      }
      parts.push(s.slice(prev, end));
      return { start, end, parts };
    }
    const range = expandRange(s.slice(start + 1, end));
    if (range) return { start, end, parts: range };
    from = start + 1;
  }
  return null;
}

/** Bash brace expansion ({a,b}, {1..3}, {a..c}), in order. Null when it exceeds `limit` words. */
export function braceExpand(text, limit = 64) {
  const budget = { left: 50_000 };
  let items = [text];
  for (let round = 0; round < 32; round++) {
    let changed = false;
    const next = [];
    for (const s of items) {
      const b = findBrace(s, budget);
      if (b === 'overflow') return null;
      if (!b) {
        next.push(s);
        continue;
      }
      changed = true;
      const prefix = s.slice(0, b.start);
      const suffix = s.slice(b.end + 1);
      for (const part of b.parts) {
        next.push(prefix + part + suffix);
        if (next.length > limit) return null;
      }
    }
    items = next;
    if (!changed) return items;
  }
  return null;
}
