// Per-program rules for the Bash guard (normal mode). Each rule receives argv words after quote
// removal, brace expansion and known-variable substitution, plus an env of helpers from bash.mjs.

import { ALLOW, Verdict, ask, deny, excerpt } from './common.mjs';
import { evaluateGit } from './git.mjs';
import { secretTokens } from './paths.mjs';
import { checkSql } from './sql.mjs';

/** @typedef {{ text: string, glob: boolean, opaque: boolean }} Word */

export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish', 'csh', 'tcsh']);
export const DOWNLOADERS = new Set(['curl', 'wget', 'aria2c', 'http', 'https', 'xh', 'fetch']);
const SCRIPTING =
  /^(python[0-9.]*|pypy[0-9.]*|node|nodejs|deno|bun|tsx|ts-node|perl|ruby|php|lua|luajit|Rscript|pwsh|powershell|osascript)$/;
export const isInterpreter = (name) => SHELLS.has(name) || SCRIPTING.test(name) || name === 'source' || name === '.';

const SECRET_VAR_RE =
  /(SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|API_?KEY|ACCESS_KEY|CREDENTIAL|AUTH_KEY|SIGNING_KEY|COOKIE_KEY|SESSION_KEY)|(^|_)PASS($|_)|_DSN$|^DATABASE(_[A-Z0-9]+)*_URL$/i;
export const isSecretVarName = (name) => SECRET_VAR_RE.test(name);
const SAFE_PRINTENV = new Set([
  'PATH',
  'HOME',
  'PWD',
  'SHELL',
  'USER',
  'LOGNAME',
  'LANG',
  'TERM',
  'TZ',
  'NODE_ENV',
  'CI',
  'HOSTNAME',
]);

const texts = (words) => words.map((w) => w.text);

/** Inline program code (node -e, python -c, perl -e, ...): secrets, env dumps, SQL, exec, protected paths. */
export function judgeInlineCode(code, lang, env) {
  const v = new Verdict();
  const hits = secretTokens(code);
  if (hits.length > 0)
    return deny('secret-file', `Inline ${lang} code references secret material (${excerpt(hits[0], 40)}).`);
  const dump =
    /\bprocess\.env\b(?!\s*(?:\.\s*[A-Za-z_$]|\[\s*['"`]))/.test(code) ||
    /\bos\.environ\b(?!\s*(?:\[|\.get\b|\.setdefault\b))/.test(code) ||
    /%ENV\b|\bENV\.(?:to_h|each|inspect|keys|to_a)\b|\bp\s+ENV\b|\$_ENV\b|\bgetenv\(\s*\)/.test(code);
  if (dump) return deny('secret-env', `Inline ${lang} code dumps the whole environment.`);
  const varRe =
    /(?:process\.env\.|process\.env\[\s*['"`]|os\.environ\[\s*['"]|os\.(?:environ\.get|getenv)\(\s*['"]|getenv\(\s*['"]|ENV\[\s*['"]|\$ENV\{\s*['"]?)([A-Za-z_][A-Za-z0-9_]*)/g;
  let m;
  while ((m = varRe.exec(code)) !== null) {
    if (isSecretVarName(m[1] ?? '')) v.add(ask('secret-env', `Inline ${lang} code reads the secret variable ${m[1]}.`));
  }
  if (/\b(?:select|insert|update|delete|drop|truncate|alter|grant|create)\b/i.test(code))
    v.add(checkSql(code, (s) => env.evaluate(s), { inline: true }));
  if (
    /child_process|\bexecSync\b|\bspawnSync\b|\bexecFileSync\b|\bos\.system\b|\bsubprocess\b|\bpopen\b|\bsystem\s*\(|\bexec\s*\(|\bspawn\s*\(/.test(
      code,
    )
  )
    v.add(ask('inline-code-exec', `Inline ${lang} code starts other programs; they cannot be checked.`));
  if (
    /\brmSync\b|\brmdirSync\b|\bunlinkSync\b|\bshutil\.rmtree\b|\bos\.remove\b|\bfs\.rm\b|\bfs\.promises\.rm\b|\brimraf\b/.test(
      code,
    )
  )
    v.add(ask('inline-code-delete', `Inline ${lang} code deletes files.`));
  for (const tok of code.split(/[\s'"`=:,;()[\]{}<>|&@!+]+/)) {
    if (!tok || tok.length > 512 || !/[./]/.test(tok)) continue;
    const d = env.checkWrite(
      { text: tok, glob: false, opaque: false },
      `Inline ${lang} code (path ${excerpt(tok, 40)})`,
    );
    if (d.decision === 'ask' && d.rule === 'protected-write') {
      v.add(d);
      break;
    }
  }
  return v.result;
}

/** Script text arriving on stdin: heredoc, here-string or a pipe from a simple producer. */
function judgeStdin(env, handle, what) {
  const body = env.stdinBody();
  if (body !== null) return handle(body);
  const prev = env.pipeFrom();
  if (!prev) return ALLOW;
  if (DOWNLOADERS.has(prev.name))
    return deny(
      'remote-script-exec',
      `Piping a download into ${what} is forbidden. Inspect and pin dependencies instead.`,
    );
  if (prev.body !== null) return handle(prev.body);
  if (prev.name === 'echo' || prev.name === 'printf') return handle(texts(prev.words.slice(1)).join(' '));
  return ask('opaque-script', `${what} reads a script piped from ${prev.name}; it cannot be checked.`);
}

function judgeShell(words, env) {
  const name = words[0]?.text ?? 'sh';
  let k = 1;
  let cFlag = false;
  while (k < words.length) {
    const t = words[k]?.text ?? '';
    if (t === '--') {
      k += 1;
      break;
    }
    if (/^[-+][oO]$/.test(t) || t === '--rcfile' || t === '--init-file') {
      k += 2;
      continue;
    }
    if (/^[-+][a-zA-Z]+$/.test(t)) {
      if (t.startsWith('-') && t.includes('c')) cFlag = true;
      k += 1;
      continue;
    }
    if (t.startsWith('--')) {
      k += 1;
      continue;
    }
    break;
  }
  const arg = words[k];
  if (cFlag) {
    if (!arg) return ALLOW;
    if (arg.opaque) {
      if (env.nestedDownloader) return deny('remote-script-exec', `${name} -c runs downloaded code.`);
      return ask('opaque-script', `${name} -c runs a script only known at run time.`);
    }
    return env.evaluate(arg.text);
  }
  if (arg) {
    if (env.isDownloaded(arg)) return deny('remote-script-exec', `${name} runs a file downloaded in the same command.`);
    if (arg.opaque && env.nestedDownloader) return deny('remote-script-exec', `${name} runs downloaded code.`);
    return ALLOW;
  }
  return judgeStdin(env, (text) => env.evaluate(text), name);
}

const CODE_OPTS = {
  node: { short: 'ep', long: ['--eval', '--print'] },
  python: { short: 'c', long: [] },
  perl: { short: 'eE', long: [] },
  ruby: { short: 'e', long: [] },
  php: { short: 'r', long: [] },
};

function judgeScripting(name, words, env) {
  const family = /^python|^pypy/.test(name)
    ? 'python'
    : ['node', 'nodejs', 'bun', 'tsx', 'ts-node'].includes(name)
      ? 'node'
      : name === 'deno'
        ? 'deno'
        : name;
  const v = new Verdict();
  if (family === 'deno') {
    const sub = words[1]?.text;
    if (sub === 'eval') return judgeInlineCode(texts(words.slice(2)).join(' '), 'deno', env);
    if (words.some((w) => /^https?:\/\//.test(w.text))) return ask('remote-script-exec', 'deno runs code from a URL.');
    return ALLOW;
  }
  if (name === 'bun' && ['x', 'add', 'install', 'i', 'remove', 'update', 'create'].includes(words[1]?.text ?? ''))
    return ask('package-install', `bun ${words[1]?.text} downloads or installs packages.`);
  const spec = CODE_OPTS[/** @type {keyof typeof CODE_OPTS} */ (family)];
  const codes = [];
  let script = null;
  let inPlace = false;
  let moduleName = null;
  for (let k = 1; k < words.length; k++) {
    const w = words[k];
    if (!w) continue;
    const t = w.text;
    if (spec && spec.long.some((l) => t === l || t.startsWith(`${l}=`))) {
      codes.push(t.includes('=') ? t.slice(t.indexOf('=') + 1) : (words[++k]?.text ?? ''));
      continue;
    }
    if (family === 'python' && t === '-m') {
      moduleName = words[k + 1]?.text ?? '';
      break;
    }
    if (t.startsWith('-') && t.length > 1 && !t.startsWith('--')) {
      if ((family === 'perl' || family === 'ruby') && t.slice(1).includes('i')) inPlace = true;
      const codeCh = spec ? [...t.slice(1)].findIndex((c) => spec.short.includes(c)) : -1;
      if (codeCh !== -1) {
        const attached = t.slice(codeCh + 2);
        codes.push(attached !== '' ? attached : (words[++k]?.text ?? ''));
        if (family !== 'perl') break;
      }
      if (family === 'python' && /^-[WX]$/.test(t)) k += 1;
      continue;
    }
    if (t.startsWith('--')) {
      if (['--require', '--import', '--loader', '--experimental-loader', '-r'].includes(t)) k += 1;
      continue;
    }
    if (codes.length === 0) script = w;
    break;
  }
  if (moduleName === 'pip' || moduleName === 'ensurepip' || moduleName === 'venv')
    v.add(
      words.some((w) => ['install', 'uninstall', 'download'].includes(w.text))
        ? ask('package-install', `python -m ${moduleName} installs packages.`)
        : ALLOW,
    );
  for (const code of codes) v.add(judgeInlineCode(code, family, env));
  if (inPlace) {
    const files = words.slice(1).filter((w) => !w.text.startsWith('-') && !codes.includes(w.text));
    for (const f of files) v.add(env.checkWrite(f, `${name} -i`));
  }
  if (codes.length === 0 && script) {
    if (env.isDownloaded(script))
      v.add(deny('remote-script-exec', `${name} runs a file downloaded in the same command.`));
    else if (script.opaque && env.nestedDownloader) v.add(deny('remote-script-exec', `${name} runs downloaded code.`));
    else if (/^https?:\/\//.test(script.text)) v.add(ask('remote-script-exec', `${name} runs code from a URL.`));
  }
  if (codes.length === 0 && !script && !moduleName)
    v.add(judgeStdin(env, (text) => judgeInlineCode(text, family, env), name));
  return v.result;
}

function judgeRm(words, env) {
  let recursive = false;
  let end = false;
  const targets = [];
  const v = new Verdict();
  for (const w of words.slice(1)) {
    const t = w.text;
    if (!end && t === '--') end = true;
    else if (!end && t === '--no-preserve-root') v.add(deny('rm-rf-dangerous', 'rm --no-preserve-root is forbidden.'));
    else if (!end && t === '--recursive') recursive = true;
    else if (!end && t.startsWith('--')) continue;
    else if (!end && t.startsWith('-') && t.length > 1 && !w.opaque) {
      if (/[rR]/.test(t)) recursive = true;
    } else targets.push(w);
  }
  for (const w of targets) v.add(env.judgeDelete(w, recursive, 'rm'));
  return v.result;
}

const FIND_WRITE_ACTIONS = new Set(['-fprint', '-fprint0', '-fprintf', '-fls']);

function judgeFind(words, env) {
  const v = new Verdict();
  const roots = [];
  let k = 1;
  while (k < words.length && /^-[HLP]$|^-O\d$|^-D$/.test(words[k]?.text ?? '')) k += words[k]?.text === '-D' ? 2 : 1;
  while (k < words.length) {
    const t = words[k]?.text ?? '';
    if (t.startsWith('-') || t === '(' || t === '!' || t === ')') break;
    roots.push(/** @type {Word} */ (words[k]));
    k += 1;
  }
  if (roots.length === 0) roots.push({ text: '.', glob: false, opaque: false });
  for (; k < words.length; k++) {
    const t = words[k]?.text ?? '';
    if (t === '-delete') for (const r of roots) v.add(env.judgeDelete(r, true, 'find -delete'));
    else if (FIND_WRITE_ACTIONS.has(t))
      v.add(env.checkWrite(words[k + 1] ?? { text: '', glob: false, opaque: true }, `find ${t}`));
    else if (['-exec', '-execdir', '-ok', '-okdir'].includes(t)) {
      const inner = [];
      k += 1;
      while (k < words.length && words[k]?.text !== ';' && words[k]?.text !== '+') {
        const w = /** @type {Word} */ (words[k]);
        inner.push(w.text.includes('{}') ? { text: w.text, glob: false, opaque: true } : w);
        k += 1;
      }
      if (inner.length > 0) v.add(env.evaluateArgv(inner));
    }
    if (v.denied) break;
  }
  return v.result;
}

/** cp, mv, install, ln, rsync, scp: sources may be secret, destinations may be protected. */
function judgeCopy(name, words, env) {
  const v = new Verdict();
  const positionals = [];
  let target = null;
  const valueOpts = new Set(['-t', '-S', '-m', '-o', '-g', '-e', '-i', '-P', '-F', '-l', '-c', '-J']);
  for (let k = 1; k < words.length; k++) {
    const w = /** @type {Word} */ (words[k]);
    const t = w.text;
    if (t === '-t' || t === '--target-directory') target = words[++k] ?? null;
    else if (t.startsWith('--target-directory=')) target = { ...w, text: t.slice(19) };
    else if (
      (name === 'rsync' && (t === '-e' || t.startsWith('--rsh') || t.startsWith('--rsync-path'))) ||
      (name === 'scp' && t === '-S')
    )
      v.add(ask('network-copy', `${name} ${t} runs a custom remote shell program.`));
    if (t.startsWith('-') && t !== '-') {
      if (valueOpts.has(t) && name !== 'cp' && name !== 'mv' && t !== '-t') k += 1;
      continue;
    }
    positionals.push(w);
  }
  if (
    (name === 'scp' || name === 'rsync' || name === 'sftp') &&
    positionals.some((w) => /^[^/]*:/.test(w.text) || w.text.includes('@'))
  )
    v.add(ask('network-copy', `${name} copies to or from another host.`));
  const sources = target ? positionals : positionals.slice(0, -1);
  const dest = target ?? positionals[positionals.length - 1];
  if (name === 'mv') for (const s of sources) v.add(env.judgeDelete(s, true, 'mv (source)'));
  if (dest && positionals.length > (target ? 0 : 1)) {
    v.add(env.checkWrite(dest, `${name} destination`));
    for (const s of sources) {
      const base = s.text.replace(/\/+$/, '').split('/').pop() ?? '';
      if (base && !s.opaque)
        v.add(env.checkWrite({ ...dest, text: `${dest.text.replace(/\/+$/, '')}/${base}` }, `${name} destination`));
    }
  }
  return v.result;
}

function judgeSed(words, env) {
  const v = new Verdict();
  let inPlace = false;
  const scripts = [];
  const positionals = [];
  for (let k = 1; k < words.length; k++) {
    const w = /** @type {Word} */ (words[k]);
    const t = w.text;
    if (t === '-e' || t === '--expression') scripts.push(words[++k]?.text ?? '');
    else if (t.startsWith('--expression=')) scripts.push(t.slice(13));
    else if (t === '-f' || t === '--file') k += 1;
    else if (t.startsWith('--in-place')) inPlace = true;
    else if (t === '-l' || t === '--line-length') k += 1;
    else if (/^-[a-zA-Z]+/.test(t)) {
      const i = t.indexOf('i');
      if (i !== -1 && !/[ef]/.test(t.slice(1, i))) inPlace = true;
      const e = t.indexOf('e');
      if (e !== -1 && (i === -1 || e < i)) scripts.push(t.slice(e + 1) || (words[++k]?.text ?? ''));
    } else positionals.push(w);
  }
  if (scripts.length === 0 && positionals.length > 0) scripts.push(/** @type {Word} */ (positionals.shift()).text);
  for (const s of scripts) {
    if (/(^|[;{}\n])\s*[\d$,]*\s*e(\s|$)/.test(s) || /\/[gIpmM0-9]*e[gIpmM0-9]*\s*($|;|\})/.test(s))
      v.add(ask('inline-code-exec', 'The sed script executes shell commands (e command or s///e).'));
    v.add(judgeInlineCode(s, 'sed', env));
  }
  if (inPlace) for (const f of positionals) v.add(env.checkWrite(f, 'sed -i'));
  return v.result;
}

function judgeDownloader(name, words, env) {
  const v = new Verdict();
  for (let k = 1; k < words.length; k++) {
    const t = words[k]?.text ?? '';
    let out = null;
    if (['-o', '--output', '-O', '--output-document'].includes(t) && !(name === 'curl' && t === '-O'))
      out = words[++k] ?? null;
    else if (t.startsWith('--output=') || t.startsWith('--output-document='))
      out = { .../** @type {Word} */ (words[k]), text: t.slice(t.indexOf('=') + 1) };
    else if (name === 'curl' && (t === '-O' || t === '--remote-name' || t === '--remote-name-all')) {
      const url = words.slice(k + 1).find((w) => /^https?:\/\//.test(w.text));
      if (url) out = { ...url, text: url.text.split('?')[0]?.split('/').pop() ?? '' };
    }
    if (out) {
      v.add(env.checkWrite(out, `${name} output`));
      env.recordDownload(out);
    }
  }
  if (name === 'wget' && !words.some((w) => /^-(O|-output-document)/.test(w.text))) {
    for (const w of words.slice(1)) {
      if (/^https?:\/\//.test(w.text)) env.recordDownload({ ...w, text: w.text.split('?')[0]?.split('/').pop() ?? '' });
    }
  }
  return v.result;
}

function judgePsql(words, env) {
  const v = new Verdict();
  const sqls = [];
  let fromFile = false;
  for (let k = 1; k < words.length; k++) {
    const t = words[k]?.text ?? '';
    if (t === '-c' || t === '--command') sqls.push(words[++k]?.text ?? '');
    else if (t.startsWith('--command=')) sqls.push(t.slice(10));
    else if (/^-c./.test(t)) sqls.push(t.slice(2));
    else if (t === '-f' || t === '--file' || t.startsWith('--file=') || /^-f./.test(t)) {
      const f = t === '-f' || t === '--file' ? words[++k]?.text : t.replace(/^--file=|^-f/, '');
      if (f !== '-') fromFile = true;
    } else if (['-o', '--output', '-L', '--log-file'].includes(t))
      v.add(env.checkWrite(words[++k] ?? { text: '', glob: false, opaque: true }, `psql ${t}`));
    else if (/^-[dhpUvPFRT]$/.test(t)) k += 1;
  }
  for (const s of sqls) v.add(checkSql(s, (x) => env.evaluate(x)));
  if (fromFile)
    v.add(ask('sql-file', 'psql -f runs a SQL file whose content is not checked; prefer dbmate migrations.'));
  if (sqls.length === 0 && !fromFile) {
    if (env.stdinRedirectFile()) v.add(ask('sql-file', 'psql reads SQL from a file whose content is not checked.'));
    else v.add(judgeStdin(env, (text) => checkSql(text, (x) => env.evaluate(x)), 'psql'));
  }
  return v.result;
}

function judgeDbmate(words) {
  const sub = words
    .slice(1)
    .find(
      (w, k, arr) =>
        !w.text.startsWith('-') &&
        ![
          '-u',
          '--url',
          '-d',
          '--migrations-dir',
          '-s',
          '--schema-file',
          '--env',
          '-e',
          '--env-file',
          '--migrations-table',
          '--wait-timeout',
        ].includes(arr[k - 1]?.text ?? ''),
    )?.text;
  if (sub && ['drop', 'rollback', 'down'].includes(sub))
    return deny('dbmate-drop', `dbmate ${sub} is destructive. Ask the human owner first.`);
  if (sub === 'load') return ask('dbmate-load', 'dbmate load replaces the schema from a file.');
  return ALLOW;
}

const PNPM_BUILTINS = new Set([
  'add',
  'install',
  'i',
  'update',
  'up',
  'upgrade',
  'remove',
  'rm',
  'uninstall',
  'un',
  'link',
  'ln',
  'unlink',
  'import',
  'rebuild',
  'rb',
  'prune',
  'fetch',
  'patch',
  'patch-commit',
  'patch-remove',
  'audit',
  'list',
  'ls',
  'll',
  'la',
  'outdated',
  'why',
  'licenses',
  'run',
  'run-script',
  'test',
  't',
  'tst',
  'exec',
  'dlx',
  'create',
  'start',
  'publish',
  'pack',
  'store',
  'root',
  'bin',
  'config',
  'c',
  'get',
  'set',
  'env',
  'setup',
  'init',
  'deploy',
  'doctor',
  'server',
  'recursive',
  'cat-file',
  'cat-index',
  'find-hash',
  'self-update',
  'approve-builds',
  'ignored-builds',
  'dedupe',
  'help',
  'login',
  'logout',
  'adduser',
  'whoami',
  'owner',
  'dist-tag',
  'deprecate',
  'unpublish',
  'token',
  'version',
]);
const PNPM_VALUE_OPTS = new Set([
  '--filter',
  '-F',
  '-C',
  '--dir',
  '--reporter',
  '--loglevel',
  '--workspace-concurrency',
  '--resume-from',
  '--changed-files-ignore-pattern',
  '--test-pattern',
]);

function judgePnpm(words, env) {
  const v = new Verdict();
  let k = 1;
  while (k < words.length) {
    const t = words[k]?.text ?? '';
    if (PNPM_VALUE_OPTS.has(t)) k += 2;
    else if (t.startsWith('-')) {
      if (/^--config\.|dangerously-allow-all-builds|ignore-scripts=false|--unsafe-perm/.test(t))
        v.add(ask('package-config', `pnpm ${t} changes dependency safety settings.`));
      k += 1;
    } else break;
  }
  const sub = words[k]?.text;
  const rest = words.slice(k + 1);
  if (!sub) return v.result;
  if (['publish', 'unpublish', 'deprecate', 'owner', 'dist-tag', 'token', 'login', 'logout', 'adduser'].includes(sub))
    return deny('package-publish', `pnpm ${sub} publishes packages or handles registry credentials.`);
  if (
    [
      'add',
      'update',
      'up',
      'upgrade',
      'remove',
      'rm',
      'uninstall',
      'un',
      'link',
      'ln',
      'unlink',
      'import',
      'rebuild',
      'rb',
      'prune',
      'patch-commit',
      'patch-remove',
      'approve-builds',
      'dedupe',
      'dlx',
      'create',
      'setup',
      'self-update',
      'deploy',
      'env',
      'set',
    ].includes(sub)
  )
    return v.add(ask('package-install', `pnpm ${sub} changes installed dependencies or tooling.`)).result;
  if (sub === 'install' || sub === 'i') {
    const frozen = rest.some((w) => w.text === '--frozen-lockfile') && !rest.some((w) => !w.text.startsWith('-'));
    return frozen
      ? v.result
      : v.add(ask('package-install', 'pnpm install without --frozen-lockfile can change the lockfile.')).result;
  }
  if (sub === 'config' || sub === 'c')
    return rest[0]?.text === 'set' || rest[0]?.text === 'delete'
      ? v.add(ask('package-config', 'Changing pnpm configuration.')).result
      : v.result;
  if (sub === 'audit')
    return rest.some((w) => w.text.startsWith('--fix'))
      ? v.add(ask('package-install', 'pnpm audit --fix rewrites package.json overrides.')).result
      : v.result;
  if (sub === 'exec') return v.add(env.evaluateArgv(rest.filter((w, i) => i > 0 || !w.text.startsWith('-')))).result;
  if (!PNPM_BUILTINS.has(sub)) return v.add(env.evaluateArgv(words.slice(k))).result;
  return v.result;
}

function judgeNpm(name, words, env) {
  const sub = words.slice(1).find((w) => !w.text.startsWith('-'))?.text;
  if (name === 'npx' || name === 'bunx' || (name === 'npm' && (sub === 'exec' || sub === 'x'))) {
    if (words.some((w) => w.text === '-y' || w.text === '--yes'))
      return deny('remote-script-exec', `${name} --yes installs and runs packages without review.`);
    if (words.some((w) => w.text === '--no-install' || w.text === '--no' || w.text === '--offline')) {
      const inner = words.slice(1).filter((w) => !w.text.startsWith('-'));
      return inner.length > 0 ? env.evaluateArgv(inner) : ALLOW;
    }
    return ask('package-install', `${name} may download and run a package that is not in the lockfile.`);
  }
  if (name === 'yarn' && sub === 'dlx') return ask('package-install', 'yarn dlx downloads and runs a package.');
  if (!sub) return ALLOW;
  if (
    [
      'publish',
      'unpublish',
      'deprecate',
      'owner',
      'access',
      'token',
      'adduser',
      'login',
      'logout',
      'team',
      'org',
      'dist-tag',
    ].includes(sub)
  )
    return deny('package-publish', `${name} ${sub} publishes packages or handles registry credentials.`);
  if (
    [
      'install',
      'i',
      'ci',
      'add',
      'update',
      'up',
      'upgrade',
      'uninstall',
      'remove',
      'rm',
      'un',
      'link',
      'ln',
      'rebuild',
      'dedupe',
      'prune',
      'init',
      'create',
      'version',
      'pkg',
      'cache',
    ].includes(sub)
  )
    return ask('package-install', `${name} ${sub} changes dependencies or package metadata.`);
  if (sub === 'config' && words.some((w) => ['set', 'delete', 'edit'].includes(w.text)))
    return ask('package-config', `Changing ${name} configuration.`);
  if (sub === 'audit' && words.some((w) => w.text === 'fix' || w.text === '--fix'))
    return ask('package-install', `${name} audit fix rewrites dependencies.`);
  return ALLOW;
}

const INSTALLERS = {
  pip: ['install', 'uninstall', 'download'],
  pip3: ['install', 'uninstall', 'download'],
  pipx: ['install', 'run', 'inject', 'upgrade'],
  uv: ['add', 'remove', 'sync', 'tool', 'pip'],
  cargo: ['install'],
  go: ['install', 'get'],
  gem: ['install', 'uninstall'],
  brew: ['install', 'uninstall', 'upgrade', 'tap'],
  apt: ['install', 'remove', 'purge', 'upgrade', 'full-upgrade', 'autoremove'],
  'apt-get': ['install', 'remove', 'purge', 'upgrade', 'dist-upgrade', 'autoremove'],
  yum: ['install', 'remove', 'update'],
  dnf: ['install', 'remove', 'update'],
  apk: ['add', 'del'],
  snap: ['install', 'remove'],
};

const INFRA = {
  kubectl: [
    'apply',
    'create',
    'delete',
    'replace',
    'patch',
    'scale',
    'rollout',
    'edit',
    'set',
    'label',
    'annotate',
    'drain',
    'cordon',
    'uncordon',
    'taint',
    'exec',
    'cp',
    'run',
    'expose',
    'autoscale',
  ],
  helm: ['install', 'upgrade', 'uninstall', 'delete', 'rollback'],
  terraform: ['apply', 'destroy', 'import', 'taint', 'untaint', 'state', 'force-unlock', 'workspace'],
  tofu: ['apply', 'destroy', 'import', 'taint', 'untaint', 'state', 'force-unlock', 'workspace'],
  pulumi: ['up', 'destroy', 'refresh', 'import', 'cancel', 'stack', 'state'],
  'ansible-playbook': ['*'],
  argocd: ['app', 'cluster', 'repo'],
  flux: ['create', 'delete', 'reconcile', 'suspend', 'resume'],
};
const CLOUD_CLIS = new Set([
  'aws',
  'gcloud',
  'gsutil',
  'bq',
  'az',
  'doctl',
  'fly',
  'flyctl',
  'vercel',
  'netlify',
  'heroku',
  'railway',
  'wrangler',
  'firebase',
  'supabase',
  'render',
  'eksctl',
  'oci',
  'ibmcloud',
]);

function judgeGh(words) {
  const t = texts(words);
  const [sub, action] = [t[1], t[2]];
  if (sub === 'auth' && (action === 'token' || t.includes('--show-token') || t.includes('-t')))
    return deny('secret-env', 'Printing the GitHub token is forbidden.');
  if (sub === 'auth' && ['login', 'logout', 'refresh', 'setup-git', 'switch'].includes(action ?? ''))
    return ask('gh-review', `gh auth ${action} changes GitHub credentials.`);
  if (sub === 'secret' && action !== 'list')
    return deny('gh-secret', 'Changing repository secrets is forbidden from the agent.');
  if ((sub === 'repo' || sub === 'release') && action === 'delete')
    return deny('gh-destructive', `gh ${sub} delete is irreversible.`);
  if (sub === 'api') {
    const method = (() => {
      for (let k = 2; k < t.length; k++) {
        if (t[k] === '-X' || t[k] === '--method') return (t[k + 1] ?? '').toUpperCase();
        if (t[k]?.startsWith('--method=')) return t[k]?.slice(9).toUpperCase();
        if (/^-X./.test(t[k] ?? '')) return t[k]?.slice(2).toUpperCase();
      }
      return t.some((x) => /^(-f|-F|--field|--raw-field|--input)(=|$)/.test(x)) ? 'POST' : 'GET';
    })();
    if (method !== 'GET' || t[2] === 'graphql')
      return ask('gh-write', `gh api ${method} ${excerpt(t[2] ?? '', 60)} changes GitHub state.`);
  }
  return ALLOW;
}

/** Normal-mode rules by program name. Wrappers and interpreters of nested scripts live in bash.mjs. */
export function judgeProgram(name, words, env) {
  const t = texts(words);
  switch (name) {
    case 'git':
      return evaluateGit(words, env.gitEnv());
    case 'rm':
      return judgeRm(words, env);
    case 'find':
      return judgeFind(words, env);
    case 'cp':
    case 'mv':
    case 'install':
    case 'ln':
    case 'rsync':
    case 'scp':
    case 'sftp':
      return judgeCopy(name, words, env);
    case 'tee':
    case 'touch':
    case 'truncate':
    case 'chown':
    case 'chgrp':
    case 'unlink':
    case 'setfacl':
    case 'chattr': {
      const v = new Verdict();
      for (const w of words.slice(1))
        if (!w.text.startsWith('-') && !(name === 'truncate' && /^[+-<>/%]?\d/.test(w.text)))
          v.add(env.checkWrite(w, name));
      return v.result;
    }
    case 'chmod': {
      const v = new Verdict();
      const mode = words.slice(1).find((w) => !w.text.startsWith('-') || /^-[rwxXst]/.test(w.text));
      if (mode && (/^[0-7]*[2367]$/.test(mode.text) || /(^|,)[ugo]*[ao][ugo]*[+=][rwxXst]*w/.test(mode.text)))
        v.add(deny('chmod-world', 'World-writable permissions are blocked.'));
      for (const w of words.slice(1)) if (w !== mode && !w.text.startsWith('-')) v.add(env.checkWrite(w, 'chmod'));
      return v.result;
    }
    case 'shred':
      return ask('rm-recursive', 'shred destroys file contents irrecoverably.');
    case 'dd': {
      const v = new Verdict();
      for (const w of words.slice(1)) {
        if (w.text.startsWith('of=/dev/')) v.add(deny('disk-destructive', 'dd to a device is forbidden.'));
        else if (w.text.startsWith('of=')) v.add(env.checkWrite({ ...w, text: w.text.slice(3) }, 'dd of='));
      }
      return v.result;
    }
    case 'sed':
      return judgeSed(words, env);
    case 'awk':
    case 'gawk':
    case 'mawk':
    case 'nawk': {
      const v = new Verdict();
      const prog = words
        .slice(1)
        .find(
          (w, k, arr) =>
            !w.text.startsWith('-') && !['-F', '-v', '-f', '-i', '-l', '-E'].includes(arr[k - 1]?.text ?? ''),
        );
      if (prog && /\bsystem\s*\(|\|\s*getline|print[f]?\b[^;]*[>|]|\|&/.test(prog.text))
        v.add(ask('inline-code-exec', 'The awk program runs commands or writes files.'));
      if (prog) v.add(judgeInlineCode(prog.text, 'awk', env));
      if (t.includes('inplace')) v.add(ask('protected-write', 'awk -i inplace edits files in place.'));
      return v.result;
    }
    case 'jq':
    case 'gojq':
    case 'yq':
      if (words.slice(1).some((w) => /\benv\b|\$ENV\b/.test(w.text)))
        return deny('secret-env', `${name} env / $ENV dumps the environment.`);
      if (name === 'yq' && t.some((x) => x === '-i' || x === '--inplace'))
        return env.checkWrite(words[words.length - 1] ?? { text: '', glob: false, opaque: true }, 'yq -i');
      return ALLOW;
    case 'psql':
      return judgePsql(words, env);
    case 'dbmate':
      return judgeDbmate(words);
    case 'pg_restore':
      return t.some((x) => x === '-c' || x === '--clean' || /^-[a-zA-Z]*c/.test(x))
        ? deny('sql-destructive', 'pg_restore --clean drops objects.')
        : ask('sql-file', 'pg_restore writes a dump into a database.');
    case 'dropdb':
    case 'dropuser':
    case 'pg_dropcluster':
      return deny('sql-destructive', `${name} is destructive. Ask the human owner first.`);
    case 'createuser':
      return t.some((x) => /^-[a-zA-Z]*[sr]|--superuser|--createrole/.test(x))
        ? deny('sql-privilege', 'Creating a superuser or role-creating user is forbidden.')
        : ask('sql-ddl', 'Creating a database role outside the bootstrap.');
    case 'curl':
    case 'wget':
      return judgeDownloader(name, words, env);
    case 'pnpm':
      return judgePnpm(words, env);
    case 'npm':
    case 'npx':
    case 'yarn':
    case 'bunx':
      return judgeNpm(name, words, env);
    case 'uvx':
      return ask('package-install', 'uvx downloads and runs a package.');
    case 'printenv':
      return words.length === 1 || words.slice(1).some((w) => !w.text.startsWith('-') && !SAFE_PRINTENV.has(w.text))
        ? deny(
            'secret-env',
            'Printing environment variables can expose secrets; print only the specific non-secret variable you need.',
          )
        : ALLOW;
    case 'export':
    case 'declare':
    case 'typeset':
    case 'readonly':
    case 'local':
      if (words.length === 1 || t.slice(1).every((x) => /^-[a-zA-Z]*p/.test(x) || /^-[xr]+$/.test(x)))
        return deny('secret-env', `${name} without assignments dumps the environment.`);
      return ALLOW;
    case 'set':
      return words.length === 1 ? deny('secret-env', '`set` without arguments dumps all variables.') : ALLOW;
    case 'ps':
      return t.slice(1).some((x) => !x.startsWith('-') && x.includes('e'))
        ? deny('secret-env', 'ps with the e modifier shows process environments.')
        : ALLOW;
    case 'gh':
      return judgeGh(words);
    case 'claude':
      if (t.some((x) => /^--(allow-)?dangerously-skip-permissions$/.test(x) || x === 'bypassPermissions'))
        return deny('permission-bypass', 'Permission bypass is forbidden in this repository.');
      return ['mcp', 'config', 'plugin', 'plugins'].includes(t[1] ?? '')
        ? ask('claude-config', `claude ${t[1]} changes the agent configuration.`)
        : ALLOW;
    case 'kill':
    case 'pkill':
    case 'killall':
      return t.slice(1).some((x) => x === '-1' || x === '1') && name === 'kill'
        ? deny('system-destructive', 'Killing PID 1 or every process is forbidden.')
        : ALLOW;
    case 'shutdown':
    case 'reboot':
    case 'halt':
    case 'poweroff':
    case 'mkfs':
    case 'fdisk':
    case 'parted':
    case 'wipefs':
    case 'mount':
    case 'umount':
      return deny('system-destructive', `${name} is forbidden in the development environment.`);
    case 'systemctl':
      return ['poweroff', 'reboot', 'halt'].includes(t[1] ?? '')
        ? deny('system-destructive', `systemctl ${t[1]} is forbidden.`)
        : ['stop', 'disable', 'mask', 'enable'].includes(t[1] ?? '')
          ? ask('system-review', `systemctl ${t[1]}.`)
          : ALLOW;
    case 'crontab':
      return t.includes('-r')
        ? deny('system-destructive', 'crontab -r deletes all scheduled jobs.')
        : t.includes('-l')
          ? ALLOW
          : ask('system-review', 'Installing scheduled jobs.');
    case 'ssh':
    case 'nc':
    case 'ncat':
    case 'netcat':
    case 'socat':
    case 'telnet':
      return ask('network-review', `${name} opens a raw or remote connection.`);
    default:
      break;
  }
  if (name.startsWith('mkfs.')) return deny('system-destructive', `${name} is forbidden.`);
  if (Object.hasOwn(INSTALLERS, name)) {
    const verbs = INSTALLERS[/** @type {keyof typeof INSTALLERS} */ (name)];
    if (t.slice(1).some((x) => verbs.includes(x)))
      return ask('package-install', `${name} installs or removes software.`);
    return ALLOW;
  }
  if (Object.hasOwn(INFRA, name)) {
    const verbs = INFRA[/** @type {keyof typeof INFRA} */ (name)];
    if (verbs.includes('*') || t.slice(1).some((x) => verbs.includes(x)))
      return deny(
        'production-target',
        `${name} ${excerpt(t.slice(1).join(' '), 40)} mutates infrastructure; blocked in development.`,
      );
    if (t.some((x) => /prod/i.test(x) && /^--(context|kube-context|kubeconfig|profile|project)/.test(x)))
      return deny('production-target', 'Targeting a production context is blocked.');
    return ask('production-target', `${name} talks to real infrastructure.`);
  }
  if (CLOUD_CLIS.has(name)) return ask('production-target', `${name} acts on a real cloud account.`);
  if (SHELLS.has(name)) return judgeShell(words, env);
  if (SCRIPTING.test(name)) return judgeScripting(name, words, env);
  return ALLOW;
}
