// Shell command evaluation: parse once, then judge every simple command (and every nested
// command string) on its argv. Strictest decision wins: deny > ask > allow.

import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOW, Verdict, ask, deny, excerpt } from './common.mjs';
import { DOWNLOADERS, isSecretVarName, judgeProgram } from './commands.mjs';
import {
  braceExpand,
  expandGlob,
  hasGlob,
  isCatastrophicTarget,
  isDisposable,
  isSecretPath,
  protectedLabel,
  relativeInside,
  resolveFrom,
  secretTokens,
} from './paths.mjs';
import { judgeReadOnly } from './readonly.mjs';
import { SUBSTITUTION_MARKER as SUBST, commandStart, parseShell } from './shell.mjs';

/** @typedef {import('./common.mjs').Decision} Decision */
/** @typedef {{ text: string, glob: boolean, opaque: boolean }} Word */

export const MAX_COMMAND_LENGTH = 20_000;
const MAX_DEPTH = 6;
export const DEFAULT_PROJECT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function defaultListDir(dir) {
  try {
    return readdirSync(dir).slice(0, 10_000);
  } catch {
    return null;
  }
}

/**
 * @param {{ cwd?: string, projectDir?: string, home?: string, currentBranch?: string | null, readOnly?: boolean,
 *   writeScope?: ((abs: string) => boolean) | null, listDir?: (dir: string) => string[] | null }} options
 */
export function makeContext(options = {}) {
  return {
    cwd: options.cwd ?? process.cwd(),
    projectDir: options.projectDir ?? DEFAULT_PROJECT_DIR,
    home: options.home ?? homedir(),
    currentBranch: options.currentBranch ?? null,
    readOnly: Boolean(options.readOnly),
    writeScope: options.writeScope ?? null,
    listDir: options.listDir ?? defaultListDir,
    depth: 0,
  };
}

/** Substitute $NAME / ${NAME} / ${NAME:-default} with values known in this script. */
function resolveVars(text, vars) {
  if (!text.includes('$')) return { text, opaque: false };
  let out = '';
  let opaque = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c !== '$') {
      out += c;
      i += 1;
      continue;
    }
    const next = text[i + 1] ?? '';
    if (next === '{') {
      const end = text.indexOf('}', i + 2);
      if (end === -1) {
        out += text.slice(i);
        opaque = true;
        break;
      }
      const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-=+])(.*))?$/s.exec(text.slice(i + 2, end));
      const value = m ? vars.get(m[1]) : undefined;
      if (!m) opaque = true;
      else if (!m[2]) {
        if (value == null) opaque = true;
        out += value ?? text.slice(i, end + 1);
      } else if (m[2].endsWith('+')) {
        if (value === undefined || value === null) opaque = true;
        out += value ? (m[3] ?? '') : '';
      } else {
        // Unknown variables most likely fall back to the default; still treat the word as opaque.
        if (value === undefined || value === null) opaque = true;
        out += value ? value : (m[3] ?? '');
      }
      i = end + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(next)) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z0-9_]/.test(text[j] ?? '')) j += 1;
      const value = vars.get(text.slice(i + 1, j));
      if (value == null) opaque = true;
      out += value ?? text.slice(i, j);
      i = j;
      continue;
    }
    if (/[0-9?!#@*$-]/.test(next)) opaque = true;
    out += c;
    i += 1;
  }
  return { text: out, opaque };
}

function expandTilde(text, home) {
  if (text === '~') return home;
  if (text.startsWith('~/')) return home + text.slice(1);
  return text;
}

function programName(text) {
  return basename(text.replace(/^\\/, ''));
}

const METADATA = new Set([
  'ls',
  'stat',
  'test',
  '[',
  '[[',
  'file',
  'du',
  'realpath',
  'readlink',
  'basename',
  'dirname',
  'echo',
  'printf',
  'wc',
  'mkdir',
]);
const GIT_METADATA = new Set(['check-ignore', 'ls-files', 'status', 'rm']);
const OUTPUT_PROGRAMS = new Set([
  'echo',
  'printf',
  'cat',
  'tee',
  'curl',
  'wget',
  'nc',
  'ncat',
  'logger',
  'print',
  'say',
  'xargs',
  'tr',
  'base64',
]);
const GREP_LIKE = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack']);
const WRAPPERS = new Set([
  'command',
  'builtin',
  'exec',
  'time',
  'nice',
  'nohup',
  'setsid',
  'timeout',
  'stdbuf',
  'ionice',
  'sudo',
  'doas',
  'env',
  'xargs',
  'watch',
  'unbuffer',
  'chronic',
  'busybox',
]);
const RO_WRAPPERS = new Set(['command', 'time', 'timeout', 'nice']);
const RO_ENV_OK = /^(LC_[A-Z]+|LANG|LANGUAGE|TZ|NO_COLOR|FORCE_COLOR|TERM|COLUMNS|LINES|CI)$/;

/** Indexes of words that are patterns or messages, not paths (grep pattern, commit -m). */
function nonPathIndexes(name, words) {
  const skip = new Set();
  const texts = words.map((w) => w.text);
  if (GREP_LIKE.has(name)) {
    let explicit = false;
    for (let k = 1; k < texts.length; k++) {
      const t = texts[k] ?? '';
      if (t === '-e' || t === '--regexp') {
        skip.add(k + 1);
        explicit = true;
      } else if (/^--regexp=|^-e./.test(t)) {
        skip.add(k);
        explicit = true;
      }
    }
    if (!explicit) {
      const first = texts.findIndex(
        (t, k) =>
          k > 0 &&
          !t.startsWith('-') &&
          !['-A', '-B', '-C', '-m', '-g', '-t', '-T', '--glob', '--type'].includes(texts[k - 1] ?? ''),
      );
      if (first > 0) skip.add(first);
    }
  }
  if (name === 'git') {
    for (let k = 1; k < texts.length; k++) {
      const t = texts[k] ?? '';
      if (['-m', '--message', '--grep', '-S', '-G', '--author', '--format', '--pretty'].includes(t)) skip.add(k + 1);
      else if (/^(--message|--grep|--format|--pretty)=|^-m./.test(t)) skip.add(k);
    }
  }
  return skip;
}

/**
 * Evaluate a shell script (one Bash tool command, or a nested command string).
 * @param {string} src
 * @param {ReturnType<typeof makeContext>} ctx
 * @returns {Decision}
 */
export function evaluateScript(src, ctx) {
  if (ctx.depth > MAX_DEPTH) return ask('nesting-too-deep', 'Command nesting is too deep to check.');
  const parsed = parseShell(src);
  const v = new Verdict();
  const f = parsed.features;
  if (f.has('unterminated') || f.has('unterminated_heredoc') || f.has('dangling_redirect'))
    v.add(ask('unparseable', 'The command could not be parsed completely (unterminated quote, heredoc or redirect).'));
  if (ctx.readOnly) {
    for (const feat of ['background', 'process_substitution', 'command_substitution', 'backtick', 'arithmetic'])
      if (f.has(feat))
        v.add(
          deny(
            'read-only-construct',
            `Read-only agent: ${feat.replace('_', ' ')} is not allowed; run the inner command on its own.`,
          ),
        );
  }
  const child = { ...ctx, depth: ctx.depth + 1 };
  for (const inner of parsed.nested) {
    v.add(evaluateScript(inner, child));
    if (v.denied) return v.result;
  }
  const state = {
    cwd: /** @type {string | null} */ (ctx.cwd),
    branchKnown: true,
    vars: /** @type {Map<string, string | null>} */ (
      new Map([
        ['HOME', ctx.home],
        ['PWD', ctx.cwd],
      ])
    ),
    dotglob: false,
    downloads: /** @type {Set<string>} */ (new Set()),
    nestedDownloader: parsed.nested.some((s) => mentionsDownloader(s, 0)),
  };
  collectVars(parsed, state, ctx);
  for (let k = 0; k < parsed.commands.length; k++) {
    v.add(evaluateCommand(parsed, k, state, ctx));
    if (v.denied) break;
  }
  return v.result;
}

function mentionsDownloader(src, depth) {
  if (depth > 3) return false;
  const parsed = parseShell(src);
  for (const c of parsed.commands) {
    const start = commandStart(c.argv);
    if (start === -1) continue;
    const args = c.argv.slice(start).map(programName);
    if (args.some((a) => DOWNLOADERS.has(a))) return true;
  }
  return parsed.nested.some((s) => mentionsDownloader(s, depth + 1));
}

function assignmentParts(text) {
  const eq = text.indexOf('=');
  return { name: text.slice(0, eq).replace(/\+$/, ''), raw: text.slice(eq + 1) };
}

/** Pre-pass: variables assigned anywhere in the script (null = value unknown at check time). */
function collectVars(parsed, state, ctx) {
  const setVar = (name, raw) => {
    if (raw === null) {
      state.vars.set(name, null);
      return;
    }
    const r = resolveVars(expandTilde(raw, ctx.home), state.vars);
    state.vars.set(name, r.opaque || r.text.includes(SUBST) ? null : r.text);
  };
  for (const c of parsed.commands) {
    for (const a of c.assignments) {
      const { name, raw } = assignmentParts(a);
      setVar(name, raw);
      if (name === 'GLOBIGNORE') state.dotglob = true;
    }
    const argv = c.argv;
    const head = argv[0];
    if (head === 'for' || head === 'select') setVar(argv[1] ?? '', null);
    const start = commandStart(argv);
    if (start === -1) continue;
    const name = argv[start];
    const rest = argv.slice(start + 1);
    if (['export', 'declare', 'typeset', 'local', 'readonly'].includes(name ?? ''))
      for (const r of rest)
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(r)) setVar(r.slice(0, r.indexOf('=')), r.slice(r.indexOf('=') + 1));
    if (['read', 'mapfile', 'readarray', 'getopts'].includes(name ?? ''))
      for (const r of rest) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(r)) state.vars.set(r, null);
    if (name === 'printf') {
      const k = rest.indexOf('-v');
      if (k !== -1 && rest[k + 1]) state.vars.set(rest[k + 1] ?? '', null);
    }
    if (name === 'shopt' && rest.includes('-s') && rest.some((r) => r === 'dotglob' || r === 'globstar'))
      state.dotglob = true;
  }
}

function makeWord(raw, glob, state, ctx) {
  const r = resolveVars(expandTilde(raw, ctx.home), state.vars);
  return { text: r.text, glob, opaque: r.opaque || r.text.includes(SUBST) };
}

/** argv words per raw argv index, after brace expansion and variable substitution. */
function buildGroups(cmd, state, ctx) {
  return cmd.argv.map((raw, k) => {
    const flags = cmd.argvFlags[k] ?? { glob: false, brace: false };
    const variants = flags.brace ? braceExpand(raw) : [raw];
    if (variants === null) return [{ text: raw, glob: flags.glob, opaque: true }];
    return variants.map((variant) => makeWord(variant, flags.glob, state, ctx));
  });
}

function secretInWord(w, state, ctx) {
  const hits = secretTokens(w.text);
  if (hits.length > 0) return hits[0];
  if (w.glob && !w.opaque) {
    const matches = expandGlob(w.text, state.cwd, ctx.listDir, state.dotglob);
    const hit = matches?.find((p) => isSecretPath(p));
    if (hit) return hit;
  }
  return null;
}

function heredocBody(cmd) {
  for (const r of cmd.redirects) {
    if (r.op === '<<' || r.op === '<<-') return r.body ?? '';
    if (r.op === '<<<') return r.target;
  }
  return null;
}

/** @returns {Decision} */
function evaluateCommand(parsed, index, state, ctx) {
  const cmd = /** @type {import('./shell.mjs').SimpleCommand} */ (parsed.commands[index]);
  const v = new Verdict();
  const groups = buildGroups(cmd, state, ctx);
  const allWords = groups.flat();
  const start = commandStart(cmd.argv);
  const words = start === -1 ? [] : groups.slice(start).flat();
  const assignments = cmd.assignments.map((a) => {
    const { name, raw } = assignmentParts(a);
    const w = makeWord(raw, false, state, ctx);
    return { name, value: w.text, opaque: w.opaque };
  });

  // Assignments: production targeting and secret paths.
  for (const a of assignments) {
    if (a.name === 'APP_ENV' && /^(production|prod|staging|live)$/i.test(a.value.trim()))
      v.add(deny('production-target', `APP_ENV=${a.value} targets a deployed environment; blocked in development.`));
    const hit = secretTokens(a.value)[0];
    if (hit) v.add(deny('secret-file', `Variable ${a.name} points at secret material (${excerpt(hit, 40)}).`));
    if (ctx.readOnly && (words.length === 0 || !RO_ENV_OK.test(a.name)))
      v.add(deny('read-only-construct', `Read-only agent: setting ${a.name} is not allowed.`));
  }

  // Redirections: secret reads/writes and writes to protected paths.
  for (const r of cmd.redirects) {
    if (r.op === '<<' || r.op === '<<-' || r.op === '<<<') continue;
    const w = makeWord(r.target, hasGlob(r.target), state, ctx);
    if ((r.op === '>&' || r.op === '<&') && /^(\d+-?|-)$/.test(w.text)) continue;
    if (/^\/dev\/(null|stdout|stderr|tty|fd\/\d+)$/.test(w.text)) continue;
    const hit = secretInWord(w, state, ctx);
    if (hit) v.add(deny('secret-file', `Redirect touches secret material (${excerpt(hit, 40)}).`));
    if (r.op === '<') continue;
    if (ctx.readOnly)
      v.add(
        deny('read-only-write', `Read-only agent: output redirection (${r.op} ${excerpt(w.text, 40)}) is not allowed.`),
      );
    else v.add(checkWrite(w, `Redirect ${r.op}`, state, ctx));
  }
  if (v.denied) return v.result;

  // Secret material named anywhere on the command line.
  const prog = words[0] ? programName(words[0].text) : cmd.argv[0] === '[[' ? '[[' : '';
  const sub = words[1]?.text ?? '';
  const metadata =
    METADATA.has(prog) ||
    (prog === 'git' && GIT_METADATA.has(sub) && !words.some((w) => w.text === '-f' || w.text === '--force'));
  if (!metadata) {
    const skip = nonPathIndexes(prog, words);
    const offset = allWords.length - words.length;
    for (let k = 0; k < allWords.length; k++) {
      if (k >= offset && skip.has(k - offset)) continue;
      const hit = secretInWord(/** @type {Word} */ (allWords[k]), state, ctx);
      if (hit)
        return v.add(
          deny(
            'secret-file',
            `Access to secret material (${excerpt(hit, 40)}) is blocked. Use .env.example for variable names only.`,
          ),
        ).result;
    }
  }
  // Secret variables printed or sent somewhere.
  if (OUTPUT_PROGRAMS.has(prog) || (words.length === 0 && cmd.redirects.length > 0)) {
    const sources = cmd.argv.concat(
      cmd.redirects.map((r) => (r.op === '<<' && !r.quotedDelimiter ? (r.body ?? '') : r.op === '<<<' ? r.target : '')),
    );
    for (const s of sources) {
      const m = /\$\{?([A-Za-z_][A-Za-z0-9_]*)/g;
      let x;
      while ((x = m.exec(s)) !== null) {
        if (isSecretVarName(x[1] ?? ''))
          return v.add(deny('secret-env', `${prog || 'The command'} would print or send the secret variable ${x[1]}.`))
            .result;
      }
    }
  }

  if (start === -1) {
    if (ctx.readOnly && ['for', 'select', 'case'].includes(cmd.argv[0] ?? ''))
      v.add(
        deny(
          'read-only-construct',
          'Read-only agent: loops and case statements are not allowed; run each command on its own.',
        ),
      );
    return v.result;
  }
  v.add(judgeArgv(words, { parsed, index, cmd, state, ctx, assignments, wrappers: 0 }));
  return v.result;
}

/**
 * Judge one argv (after keywords). Handles wrappers and nested scripts, then per-program rules.
 * @param {Word[]} words
 */
function judgeArgv(words, scope) {
  const { state, ctx } = scope;
  const first = words[0];
  if (!first) return ALLOW;
  if (first.opaque) {
    const v = new Verdict().add(
      ask('opaque-command', `The program name (${excerpt(first.text, 40)}) is only known at run time.`),
    );
    if (!first.text.includes(SUBST)) v.add(judgeArgv([{ ...first, opaque: false }, ...words.slice(1)], scope));
    return v.result;
  }
  const name = programName(first.text);
  if (scope.wrappers > 8) return ask('nesting-too-deep', 'Too many nested wrapper commands.');
  const inner = (rest, extraAssignments = []) =>
    judgeArgv(rest, {
      ...scope,
      wrappers: scope.wrappers + 1,
      assignments: scope.assignments.concat(extraAssignments),
    });

  if (WRAPPERS.has(name)) {
    if (ctx.readOnly && !RO_WRAPPERS.has(name))
      return deny('read-only-allowlist', `Read-only agent: ${name} is not allowed.`);
    return judgeWrapper(name, words, scope, inner);
  }
  switch (name) {
    case 'eval':
      return evaluateNested(
        words
          .slice(1)
          .map((w) => w.text)
          .join(' '),
        scope,
      );
    case 'trap':
      return words.length >= 3 && !words[1]?.text.startsWith('-') ? evaluateNested(words[1]?.text ?? '', scope) : ALLOW;
    case 'alias': {
      const v = new Verdict();
      for (const w of words.slice(1))
        if (w.text.includes('=')) v.add(evaluateNested(w.text.slice(w.text.indexOf('=') + 1), scope));
      return v.result;
    }
    case 'cd':
    case 'pushd':
    case 'popd': {
      const target = words.find((w, k) => k > 0 && !w.text.startsWith('-'));
      state.branchKnown = false;
      if (name === 'popd' || (target && target.opaque)) state.cwd = null;
      else state.cwd = target ? resolveFrom(state.cwd, target.text, ctx.home) : ctx.home;
      return ALLOW;
    }
    case 'source':
    case '.': {
      const file = words[1];
      if (file && (isDownloaded(file, state, ctx) || (file.opaque && state.nestedDownloader)))
        return deny('remote-script-exec', 'Sourcing downloaded code is forbidden.');
      return ctx.readOnly ? deny('read-only-allowlist', 'Read-only agent: source is not allowed.') : ALLOW;
    }
    default:
      break;
  }
  const v = new Verdict();
  if (GREP_LIKE.has(name) && !ctx.readOnly) v.add(judgeRecursiveGrep(name, words, state, ctx));
  v.add(judgeProgram(name, words, programEnv(scope)));
  if (ctx.readOnly && !v.denied) v.add(judgeReadOnly(name, words, { projectDir: ctx.projectDir, cwd: state.cwd }));
  return v.result;
}

function evaluateNested(script, scope) {
  return evaluateScript(script, { ...scope.ctx, cwd: scope.state.cwd, depth: scope.ctx.depth + 1 });
}

/** Unwrap command/env/sudo/timeout/xargs/... and judge the wrapped command. */
function judgeWrapper(name, words, scope, inner) {
  const t = words.map((w) => w.text);
  let k = 1;
  switch (name) {
    case 'command':
    case 'builtin':
      while (k < t.length && /^-[pvV]+$/.test(t[k] ?? '')) {
        if (/[vV]/.test(t[k] ?? '')) return ALLOW;
        k += 1;
      }
      return inner(words.slice(k));
    case 'exec':
      while (k < t.length && (t[k] ?? '').startsWith('-')) k += t[k] === '-a' ? 2 : 1;
      return inner(words.slice(k));
    case 'time':
    case 'nice':
    case 'ionice':
    case 'stdbuf': {
      const v = new Verdict();
      const valueOpts =
        {
          time: ['-o', '--output', '-f', '--format'],
          nice: ['-n', '--adjustment'],
          ionice: ['-c', '-n', '-p'],
          stdbuf: ['-i', '-o', '-e'],
        }[name] ?? [];
      while (k < t.length && (t[k] ?? '').startsWith('-')) {
        const o = t[k] ?? '';
        if (name === 'time' && (o === '-o' || o === '--output'))
          v.add(checkWrite(words[k + 1], 'time -o', scope.state, scope.ctx));
        k += valueOpts.includes(o) ? 2 : 1;
      }
      return v.add(inner(words.slice(k))).result;
    }
    case 'nohup':
    case 'setsid':
    case 'unbuffer':
    case 'chronic':
    case 'busybox':
      return inner(words.slice(1));
    case 'timeout':
      while (k < t.length && (t[k] ?? '').startsWith('-'))
        k += ['-s', '-k', '--signal', '--kill-after'].includes(t[k] ?? '') ? 2 : 1;
      return inner(words.slice(k + 1));
    case 'sudo':
    case 'doas': {
      let shell = false;
      while (k < t.length && (t[k] ?? '').startsWith('-')) {
        const o = t[k] ?? '';
        if (/^-[a-zA-Z]*[si]/.test(o)) shell = true;
        k += /^-[ugCDhprtTU]$/.test(o) ? 2 : 1;
      }
      if (shell) return evaluateNested(t.slice(k).join(' '), scope);
      return inner(words.slice(k));
    }
    case 'env': {
      const extra = [];
      while (k < t.length) {
        const o = t[k] ?? '';
        if (o === '-S' || o === '--split-string' || o.startsWith('--split-string=') || /^-S./.test(o)) {
          const s = o === '-S' || o === '--split-string' ? (t[k + 1] ?? '') : o.replace(/^--split-string=|^-S/, '');
          return evaluateNested([s, ...t.slice(k + (o === '-S' || o === '--split-string' ? 2 : 1))].join(' '), scope);
        }
        if (o === '-u' || o === '--unset' || o === '-C' || o === '--chdir') k += 2;
        else if (o.startsWith('-')) k += 1;
        else if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(o)) {
          const name2 = o.slice(0, o.indexOf('='));
          const value = o.slice(o.indexOf('=') + 1);
          if (name2 === 'APP_ENV' && /^(production|prod|staging|live)$/i.test(value))
            return deny('production-target', `APP_ENV=${value} targets a deployed environment.`);
          extra.push({ name: name2, value, opaque: false });
          k += 1;
        } else break;
      }
      if (k >= t.length) return deny('secret-env', 'env without a command dumps the environment.');
      return inner(words.slice(k), extra);
    }
    case 'xargs': {
      while (k < t.length && (t[k] ?? '').startsWith('-')) k += /^-[adEeIiLlnPs]$/.test(t[k] ?? '') ? 2 : 1;
      const rest = words.slice(k);
      if (rest.length === 0) return ALLOW;
      return inner([...rest, { text: '{xargs input}', glob: false, opaque: true }]);
    }
    case 'watch':
      while (k < t.length && (t[k] ?? '').startsWith('-')) k += /^-[nd]$/.test(t[k] ?? '') ? 2 : 1;
      return evaluateNested(t.slice(k).join(' '), scope);
    default:
      return ALLOW;
  }
}

function isDownloaded(w, state, ctx) {
  if (w.opaque) return false;
  const abs = resolveFrom(state.cwd, w.text, ctx.home);
  return Boolean(abs && state.downloads.has(abs)) || state.downloads.has(basename(w.text));
}

/** @returns {Decision} */
function checkWrite(word, how, state, ctx) {
  if (!word) return ALLOW;
  if (word.opaque) return ctx.writeScope ? deny('agent-scope', `${how}: the target is only known at run time.`) : ALLOW;
  const paths = word.glob
    ? (expandGlob(word.text, state.cwd, ctx.listDir, state.dotglob) ?? [])
    : [resolveFrom(state.cwd, word.text, ctx.home)];
  for (const abs of paths) {
    if (!abs) continue;
    if (isSecretPath(abs)) return deny('secret-file', `${how} writes secret material (${excerpt(abs, 60)}).`);
    const label = protectedLabel(abs, ctx.projectDir, ctx.home);
    if (label)
      return ask(
        'protected-write',
        `${how} modifies ${label}, which controls the security posture. A human must confirm.`,
      );
    if (ctx.writeScope && !ctx.writeScope(abs))
      return deny('agent-scope', `${how} writes outside this agent's allowed paths (${excerpt(abs, 60)}).`);
  }
  return ALLOW;
}

/** @returns {Decision} */
function judgeDelete(word, recursive, how, state, ctx) {
  if (word.opaque)
    return recursive ? ask('rm-recursive', `${how}: recursive delete of a path only known at run time.`) : ALLOW;
  const literal = resolveFrom(state.cwd, word.text.replace(/\/+$/, '') || '/', ctx.home);
  if (word.glob) {
    const parent = resolveFrom(state.cwd, dirname(word.text), ctx.home);
    const lastSeg = word.text.replace(/\/+$/, '').split('/').pop() ?? '';
    if (recursive && parent && isCatastrophicTarget(parent, ctx.projectDir, ctx.home) && /^\.?\*$/.test(lastSeg))
      return deny('rm-rf-dangerous', `${how} ${excerpt(word.text, 40)} deletes everything in ${parent}.`);
  }
  const paths = word.glob ? expandGlob(word.text, state.cwd, ctx.listDir, state.dotglob) : [literal];
  if (paths === null) return ask('rm-recursive', `${how}: cannot determine what ${excerpt(word.text, 40)} matches.`);
  const v = new Verdict();
  for (const abs of paths) {
    if (!abs) {
      if (recursive) v.add(ask('rm-recursive', `${how}: the working directory is unknown.`));
      continue;
    }
    if (recursive && isCatastrophicTarget(abs, ctx.projectDir, ctx.home))
      return deny('rm-rf-dangerous', `${how} would delete ${abs} (root, home, the project or its history).`);
    const rel = relativeInside(ctx.projectDir, abs);
    if (rel !== null && (rel === '.git' || rel.startsWith('.git/')))
      v.add(
        recursive
          ? deny('rm-rf-dangerous', `${how} deletes git history (${rel}).`)
          : ask('protected-write', `${how} deletes git internals (${rel}).`),
      );
    if (isSecretPath(abs)) return deny('secret-file', `${how} touches secret material.`);
    const label = protectedLabel(abs, ctx.projectDir, ctx.home);
    if (label) v.add(ask('protected-write', `${how} deletes ${label}, which controls the security posture.`));
    else if (recursive && !isDisposable(abs, ctx.projectDir))
      v.add(ask('rm-recursive', `${how}: recursive delete of ${excerpt(abs, 60)} (not build output).`));
    if (ctx.writeScope && !ctx.writeScope(abs))
      v.add(deny('agent-scope', `${how} outside this agent's allowed paths.`));
  }
  return v.result;
}

/** Recursive readers (grep -r, git grep --no-index) over directories that hold secret files. */
function recursiveRead(dirs, excludes, how, state, ctx) {
  const targets = dirs.length > 0 ? dirs : [{ text: '.', glob: false, opaque: false }];
  for (const d of targets) {
    if (d.opaque) continue;
    const abs = resolveFrom(state.cwd, d.text, ctx.home);
    const entries = abs ? ctx.listDir(abs) : null;
    const secret = entries?.find(
      (e) => isSecretPath(e) && !excludes.some((x) => x === e || (x.endsWith('*') && e.startsWith(x.slice(0, -1)))),
    );
    if (secret)
      return ask(
        'secret-recursive-read',
        `${how} would also read ${secret} in ${excerpt(abs ?? '', 60)}; add --exclude='${secret}' or narrow the path.`,
      );
  }
  return ALLOW;
}

/** grep -r / rg --hidden --no-ignore over a directory with secret files: ask (normal mode). */
function judgeRecursiveGrep(name, words, state, ctx) {
  const t = words.map((w) => w.text);
  const shorts = t.filter((x) => /^-[a-zA-Z.]+$/.test(x)).join('');
  let recursive;
  if (name === 'rg' || name === 'ag' || name === 'ack') {
    const u = (shorts.match(/u/g) ?? []).length;
    recursive =
      (u >= 2 || t.includes('--hidden') || shorts.includes('.')) &&
      (u >= 1 || t.some((x) => x.startsWith('--no-ignore')));
  } else {
    recursive =
      /[rR]/.test(shorts) ||
      t.some((x) => /^--(recursive|dereference-recursive)$|^(--directories=|-d)recurse$/.test(x));
  }
  if (!recursive) return ALLOW;
  const excludes = t
    .filter((x) => x.startsWith('--exclude=') || x.startsWith('--glob=!') || x.startsWith('-g!'))
    .map((x) => x.replace(/^--exclude=|^--glob=!|^-g!/, ''));
  const skip = nonPathIndexes(name, words);
  const dirs = words.filter((w, k) => k > 0 && !skip.has(k) && !w.text.startsWith('-'));
  return recursiveRead(dirs, excludes, `${name} (recursive)`, state, ctx);
}

/** Helpers handed to per-program rules. */
function programEnv(scope) {
  const { parsed, index, cmd, state, ctx } = scope;
  return {
    ctx,
    state,
    readOnly: ctx.readOnly,
    assignments: scope.assignments,
    nestedDownloader: state.nestedDownloader,
    evaluate: (script) => evaluateNested(script, scope),
    evaluateArgv: (words) => judgeArgv(words, { ...scope, wrappers: scope.wrappers + 1 }),
    checkWrite: (w, how) => checkWrite(w, how, state, ctx),
    judgeDelete: (w, recursive, how) => judgeDelete(w, recursive, how, state, ctx),
    recursiveRead: (dirs, excludes) => recursiveRead(dirs, excludes, 'git grep --no-index', state, ctx),
    stdinBody: () => heredocBody(cmd),
    stdinRedirectFile: () => cmd.redirects.some((r) => r.op === '<'),
    pipeFrom: () => {
      if (cmd.separator !== '|' && cmd.separator !== '|&') return null;
      const prev = parsed.commands[index - 1];
      if (!prev) return null;
      const start = commandStart(prev.argv);
      const words = start === -1 ? [] : buildGroups(prev, state, ctx).slice(start).flat();
      let w = words;
      while (w[0] && WRAPPERS.has(programName(w[0].text)) && w.length > 1)
        w = w.slice(1).filter((x, i) => i > 0 || !x.text.startsWith('-'));
      return { name: w[0] ? programName(w[0].text) : '', words: w, body: heredocBody(prev) };
    },
    isDownloaded: (w) => isDownloaded(w, state, ctx),
    recordDownload: (w) => {
      if (w.opaque) return;
      const abs = resolveFrom(state.cwd, w.text, ctx.home);
      if (abs) state.downloads.add(abs);
      state.downloads.add(basename(w.text));
    },
    gitEnv: () => ({
      readOnly: ctx.readOnly,
      assignments: scope.assignments,
      implicitBranch: () =>
        state.branchKnown && ctx.currentBranch && ctx.currentBranch !== 'HEAD' ? ctx.currentBranch : null,
      isWholeTree: (w) => {
        if (w.opaque) return true;
        if (['.', './', '*', ':/', ':/*', ':(top)', '/', '..', '../'].includes(w.text)) return true;
        const abs = resolveFrom(state.cwd, w.text, ctx.home);
        return Boolean(abs && (abs === ctx.projectDir || ctx.projectDir.startsWith(`${abs}/`) || abs === '/'));
      },
      pathExists: (w) => {
        const abs = w.opaque ? null : resolveFrom(state.cwd, w.text, ctx.home);
        return Boolean(abs && ctx.listDir(dirname(abs))?.includes(basename(abs)));
      },
      checkWrite: (w, how) => checkWrite(w, how, state, ctx),
      recursiveRead: (dirs, excludes) => recursiveRead(dirs, excludes, 'git grep --no-index', state, ctx),
    }),
  };
}

export { checkWrite as _checkWrite, recursiveRead as _recursiveRead };
