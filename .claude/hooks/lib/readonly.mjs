// Read-only allowlist for review agents (security-auditor, principal-architect, Explore, Plan).
// Applied on top of the normal rules: a command must be on this list AND use no option that
// writes files, runs other programs or reads outside the checks. Anything else is denied.

import { ALLOW, deny, excerpt } from './common.mjs';
import { isReadOnlySql } from './sql.mjs';

const RO_PLAIN = new Set([
  'ls',
  'pwd',
  'cat',
  'head',
  'tail',
  'wc',
  'file',
  'stat',
  'du',
  'df',
  'basename',
  'dirname',
  'realpath',
  'readlink',
  'echo',
  'printf',
  'whoami',
  'id',
  'uname',
  'which',
  'true',
  'false',
  'test',
  '[',
  'nproc',
  'free',
  'uptime',
  'tr',
  'cut',
  'comm',
  'cmp',
  'column',
  'fold',
  'nl',
  'tac',
  'rev',
  'seq',
  'sha256sum',
  'sha1sum',
  'sha512sum',
  'md5sum',
  'cksum',
  'od',
  'hexdump',
  'strings',
  'expr',
  'type',
  'sleep',
  'cd',
  'pushd',
  'popd',
  'actionlint',
  'shellcheck',
]);
export const READ_ONLY_SCRIPTS = new Set([
  'verify',
  'lint',
  'typecheck',
  'test',
  'test:hooks',
  'test:integration',
  'format:check',
  'db:status',
  'audit:deps',
]);

const no = (reason) => deny('read-only-option', `Read-only agent: ${reason}`);

/** Expand short-option clusters; `valueShort` options consume the rest of the cluster or the next word. */
function shortFlags(args, valueShort = '') {
  const flags = new Set();
  const positionals = [];
  for (let k = 0; k < args.length; k++) {
    const t = args[k] ?? '';
    if (t === '--') {
      positionals.push(...args.slice(k + 1));
      break;
    }
    if (t.startsWith('--') || !t.startsWith('-') || t === '-') {
      if (!t.startsWith('--')) positionals.push(t);
      continue;
    }
    for (let c = 1; c < t.length; c++) {
      const ch = t[c] ?? '';
      flags.add(ch);
      if (valueShort.includes(ch)) {
        if (c === t.length - 1) k += 1;
        break;
      }
    }
  }
  return { flags, positionals };
}

const SED_PRINT_PART = /^(?:(?:\d+|\$|\/[^/]*\/)(?:,(?:\d+|\$|\/[^/]*\/|[+~]\d+))?)?\s*(?:p|=|q|\d*q)?$/;

/** Allow print-only and safe-substitution sed scripts (no w/W/e/r/R commands or flags). */
function sedScriptIsReadOnly(script) {
  for (const part of script.split(/[;\n]/).map((s) => s.trim())) {
    if (part === '' || SED_PRINT_PART.test(part)) continue;
    const m = /^(?:\d+(?:,\d+)?\s*)?s(.)/.exec(part);
    if (!m) return false;
    const d = m[1] ?? '/';
    let i = m[0].length;
    let seen = 0;
    while (i < part.length && seen < 2) {
      if (part[i] === '\\') i += 2;
      else {
        if (part[i] === d) seen += 1;
        i += 1;
      }
    }
    if (seen < 2 || !/^[gpiImM0-9]*$/.test(part.slice(i))) return false;
  }
  return true;
}

const NODE_SCRIPTS = ['.claude/hooks/selftest.mjs', '.claude/hooks/probe.mjs'];

/**
 * @param {string} name program basename
 * @param {{ text: string }[]} words argv including the program
 * @param {{ projectDir: string, cwd: string | null }} env
 */
export function judgeReadOnly(name, words, env) {
  const args = words.slice(1).map((w) => w.text);
  const has = (...opts) => args.some((a) => opts.some((o) => a === o || a.startsWith(`${o}=`)));
  if (RO_PLAIN.has(name)) {
    if (name === 'date' && has('-s', '--set')) return no('date --set changes the clock.');
    return ALLOW;
  }
  switch (name) {
    case 'git':
      // evaluateGit (git.mjs) already applied its own read-only subcommand allowlist.
      return ALLOW;
    case 'date':
      return has('-s', '--set') ? no('date --set changes the clock.') : ALLOW;
    case 'hostname':
      return args.some((a) => !a.startsWith('-')) || has('-F', '--file') ? no('hostname may only be read.') : ALLOW;
    case 'diff':
      return has('-r', '--recursive', '-N', '--new-file') || args.some((a) => /^-[a-zA-Z]*r/.test(a))
        ? no('recursive diff reads whole directories; diff named files.')
        : ALLOW;
    case 'sort':
      return has('-o', '--output', '--compress-program') ||
        args.some((a) => /^-[a-zA-Z]*o/.test(a) && !a.startsWith('--'))
        ? no('sort -o writes a file.')
        : ALLOW;
    case 'uniq':
      return shortFlags(args, 'fsw').positionals.length > 1 ? no('uniq with two operands writes the second.') : ALLOW;
    case 'tree':
      return has('-o') ? no('tree -o writes a file.') : ALLOW;
    case 'jq':
    case 'gojq':
      return ALLOW;
    case 'grep':
    case 'egrep':
    case 'fgrep': {
      const { flags } = shortFlags(args, 'efmABCdD');
      if (
        flags.has('r') ||
        flags.has('R') ||
        has('--recursive', '--dereference-recursive') ||
        args.some((a) => /^(-d|--directories)=?recurse$/.test(a)) ||
        args.includes('recurse')
      )
        return no('recursive grep also reads ignored files such as .env; use rg or git grep.');
      return ALLOW;
    }
    case 'rg': {
      if (has('--pre', '--hostname-bin')) return no('rg --pre/--hostname-bin runs other programs.');
      const unrestricted = args
        .filter((a) => /^-[a-zA-Z.]*u/.test(a) && !a.startsWith('--'))
        .reduce((n, a) => n + (a.match(/u/g)?.length ?? 0), 0);
      const hidden = unrestricted >= 2 || has('--hidden') || args.some((a) => /^-[a-zA-Z]*\./.test(a));
      const noIgnore = unrestricted >= 1 || args.some((a) => a.startsWith('--no-ignore'));
      return hidden && noIgnore ? no('rg --hidden --no-ignore reads ignored secret files.') : ALLOW;
    }
    case 'find':
      return args.some((a) =>
        ['-delete', '-exec', '-execdir', '-ok', '-okdir', '-fprint', '-fprint0', '-fprintf', '-fls'].includes(a),
      )
        ? no('find may not delete, write or execute.')
        : ALLOW;
    case 'sed': {
      const scripts = [];
      const files = [];
      for (let k = 0; k < args.length; k++) {
        const a = args[k] ?? '';
        if (a === '-e' || a === '--expression') scripts.push(args[++k] ?? '');
        else if (a.startsWith('--expression=')) scripts.push(a.slice(13));
        else if (
          /^(-n|--quiet|--silent|-E|-r|--regexp-extended|-s|--separate|-z|--null-data|-u|--unbuffered|--posix|--debug|--sandbox)$/.test(
            a,
          ) ||
          /^-[nErsuz]+$/.test(a)
        )
          continue;
        else if (a.startsWith('-')) return no(`sed option ${a} is not allowed (in-place editing or script files).`);
        else files.push(a);
      }
      if (scripts.length === 0) scripts.push(files.shift() ?? '');
      return scripts.every(sedScriptIsReadOnly)
        ? ALLOW
        : no('the sed script may only print or substitute (no w, e, r commands).');
    }
    case 'node': {
      if (args.length === 1 && (args[0] === '--version' || args[0] === '-v')) return ALLOW;
      const script = args[0] ?? '';
      const rel = script.startsWith(env.projectDir)
        ? script.slice(env.projectDir.length + 1)
        : script.replace(/^\.\//, '');
      return NODE_SCRIPTS.includes(rel) ? ALLOW : no('node may only run the hook self-test or probe.');
    }
    case 'pnpm':
      return judgePnpmReadOnly(args);
    case 'npm': {
      const sub = args.find((a) => !a.startsWith('-'));
      if (args.length === 1 && (args[0] === '--version' || args[0] === '-v')) return ALLOW;
      if (
        ['view', 'info', 'show', 'v', 'ls', 'list', 'll', 'la', 'outdated', 'why', 'explain', 'help'].includes(
          sub ?? '',
        )
      )
        return ALLOW;
      if (sub === 'audit' && !args.includes('fix') && !has('--fix')) return ALLOW;
      return no(`npm ${sub ?? ''} is not read-only.`);
    }
    case 'gitleaks': {
      if (args.some((a) => ['version', 'help', '--version', '-h', '--help'].includes(a))) return ALLOW;
      if (has('--report-path', '-r')) return no('gitleaks may not write reports.');
      return args.includes('--redact') ? ALLOW : no('run gitleaks with --redact so findings do not print secrets.');
    }
    case 'osv-scanner':
    case 'semgrep':
    case 'trivy':
    case 'syft':
    case 'grype':
      if (
        has('-o', '--output', '--output-file', '--file', '--autofix') ||
        ['fix', 'login', 'publish', 'server', 'plugin'].includes(args[0] ?? '')
      )
        return no(`${name} may not write files, fix code or change its setup.`);
      return ALLOW;
    case 'gh': {
      const [sub, action] = args;
      if (sub === 'api') {
        if (args[1] === 'graphql') return no('gh api graphql may mutate.');
        for (let k = 1; k < args.length; k++) {
          const a = args[k] ?? '';
          if ((a === '-X' || a === '--method') && (args[k + 1] ?? '').toUpperCase() !== 'GET')
            return no('gh api may only GET.');
          if (/^(-X|--method=)./.test(a) && a.replace(/^-X|^--method=/, '').toUpperCase() !== 'GET')
            return no('gh api may only GET.');
          if (/^(-f|-F|--field|--raw-field|--input)(=|$)/.test(a)) return no('gh api fields imply a write.');
        }
        return ALLOW;
      }
      const reads = {
        pr: ['view', 'list', 'diff', 'checks', 'status'],
        issue: ['view', 'list', 'status'],
        run: ['view', 'list'],
        repo: ['view'],
        release: ['view', 'list'],
        workflow: ['view', 'list'],
      };
      return Object.hasOwn(reads, sub ?? '') && reads[/** @type {keyof typeof reads} */ (sub)].includes(action ?? '')
        ? ALLOW
        : no(`gh ${sub ?? ''} ${action ?? ''} is not read-only.`);
    }
    case 'psql': {
      let sql = null;
      for (let k = 0; k < args.length; k++) {
        const a = args[k] ?? '';
        if (a === '-c' || a === '--command') sql = (sql ?? '') + (args[++k] ?? '') + ';';
        else if (a.startsWith('--command=')) sql = (sql ?? '') + a.slice(10) + ';';
        else if (/^-(f|o|L)$|^--(file|output|log-file)/.test(a))
          return no('psql may not read SQL files or write output files.');
      }
      if (sql === null) return no('psql needs an explicit read-only -c statement.');
      return isReadOnlySql(sql) ? ALLOW : no(`SQL is not read-only: ${excerpt(sql)}`);
    }
    case 'dbmate':
      return args.filter((a) => !a.startsWith('-')).every((a) => a === 'status')
        ? ALLOW
        : no('dbmate may only show status.');
    default:
      return deny('read-only-allowlist', `Read-only agent: ${name} is not in the read-only allowlist.`);
  }
}

function judgePnpmReadOnly(args) {
  let k = 0;
  while (k < args.length && (args[k] ?? '').startsWith('-')) {
    const a = args[k] ?? '';
    if (a.startsWith('--config')) return no('pnpm configuration overrides are not allowed.');
    k += ['--filter', '-F', '-C', '--dir', '--reporter'].includes(a) ? 2 : 1;
  }
  const sub = args[k] ?? '';
  const rest = args.slice(k + 1);
  if (sub === 'run' || sub === 'run-script')
    return READ_ONLY_SCRIPTS.has(rest[0] ?? '') ? ALLOW : no(`pnpm run ${rest[0] ?? ''} is not a read-only script.`);
  if (READ_ONLY_SCRIPTS.has(sub)) return ALLOW;
  if (sub === 'audit')
    return rest.some((a) => a.startsWith('--fix')) ? no('pnpm audit --fix writes package.json.') : ALLOW;
  if (['ls', 'list', 'll', 'la', 'why', 'outdated', '--version', '-v'].includes(sub)) return ALLOW;
  if (sub === 'licenses' && ['ls', 'list'].includes(rest[0] ?? '')) return ALLOW;
  if (sub === 'exec') {
    const [tool, ...targs] = rest;
    if (tool === 'vitest')
      return ['run', 'list', 'related'].includes(targs[0] ?? '')
        ? ALLOW
        : no('vitest must run once (vitest run), not watch.');
    if (tool === 'tsc') return targs.includes('--noEmit') ? ALLOW : no('tsc must run with --noEmit.');
    if (tool === 'eslint')
      return targs.some((a) => a === '--fix' || a.startsWith('--output-file') || a === '-o' || a.startsWith('--cache'))
        ? no('eslint may not fix or write files.')
        : ALLOW;
    if (tool === 'prettier')
      return targs.some((a) => ['--check', '-c', '--list-different', '-l'].includes(a)) &&
        !targs.some((a) => a === '--write' || a === '-w')
        ? ALLOW
        : no('prettier may only --check.');
    return no(`pnpm exec ${tool ?? ''} is not allowed.`);
  }
  return no(`pnpm ${sub} is not read-only.`);
}
