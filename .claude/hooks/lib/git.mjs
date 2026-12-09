// git rules, judged on argv after quote removal. Covers force/delete/bulk pushes, pushes to
// protected or unassigned branches, history rewrites, discarding work, skipping hooks, config
// that executes programs, and options that write files or read outside the repository.

import { ALLOW, Verdict, ask, deny, excerpt } from './common.mjs';

/** @typedef {{ text: string, glob: boolean, opaque: boolean }} Word */

const PROTECTED_BRANCHES = new Set(['main', 'master', 'production', 'prod', 'release', 'staging', 'trunk', 'live']);
export function isProtectedBranch(name) {
  const b = name.toLowerCase();
  return PROTECTED_BRANCHES.has(b) || /^(release|production|prod)[/-]/.test(b);
}

/** git accepts unambiguous prefixes of long options: treat any prefix (>= 5 chars) as the option. */
function longMatches(given, canonical) {
  return given === canonical || (given.length >= 5 && canonical.startsWith(given));
}

/**
 * Parse options of one git subcommand.
 * @param {Word[]} args
 * @param {{ valueShort?: string, optionalShort?: string, valueLong?: string[] }} spec
 */
export function parseOpts(args, spec = {}) {
  const valueShort = spec.valueShort ?? '';
  const optionalShort = spec.optionalShort ?? '';
  const valueLong = spec.valueLong ?? [];
  const flags = new Set();
  /** @type {{ name: string, value: string | undefined }[]} */
  const longs = [];
  /** @type {{ ch: string, value: string | undefined }[]} */
  const shortValues = [];
  /** @type {Word[]} */
  const positionals = [];
  let dashdash = -1;
  for (let k = 0; k < args.length; k++) {
    const w = args[k];
    if (!w) continue;
    const t = w.text;
    if (dashdash !== -1) {
      positionals.push(w);
      continue;
    }
    if (t === '--') {
      dashdash = positionals.length;
      continue;
    }
    if (t.startsWith('--') && t.length > 2) {
      const eq = t.indexOf('=');
      const name = eq === -1 ? t : t.slice(0, eq);
      let value = eq === -1 ? undefined : t.slice(eq + 1);
      if (value === undefined && valueLong.some((v) => longMatches(name, v))) {
        value = args[k + 1]?.text;
        k += 1;
      }
      longs.push({ name, value });
      continue;
    }
    if (t.startsWith('-') && t.length > 1 && !w.opaque) {
      for (let c = 1; c < t.length; c++) {
        const ch = t[c] ?? '';
        if (valueShort.includes(ch)) {
          const attached = t.slice(c + 1);
          let value = attached;
          if (attached === '') {
            value = args[k + 1]?.text ?? '';
            k += 1;
          }
          shortValues.push({ ch, value });
          break;
        }
        flags.add(ch);
        if (optionalShort.includes(ch)) {
          shortValues.push({ ch, value: t.slice(c + 1) });
          break;
        }
      }
      continue;
    }
    positionals.push(w);
  }
  const has = (...names) => longs.some((l) => names.some((n) => longMatches(l.name, n)));
  const value = (name) => longs.find((l) => longMatches(l.name, name))?.value;
  const shortValue = (ch) => shortValues.find((s) => s.ch === ch)?.value;
  return { flags, longs, shortValues, positionals, dashdash, has, value, shortValue };
}

const DANGEROUS_CONFIG = [
  /^alias\./,
  /^core\.(hookspath|fsmonitor|sshcommand|pager|editor|gitproxy|askpass|attributesfile|worktree|bare)$/,
  /^credential\./,
  /^url\./,
  /^diff\.external$/,
  /\.textconv$/,
  /^diff\..+\.command$/,
  /^filter\./,
  /^merge\..+\.driver$/,
  /^sequence\.editor$/,
  /^gpg\./,
  /^pager\./,
  /^include\./,
  /^includeif\./,
  /^uploadpack\./,
  /^receive\./,
  /^remote\..+\.(receivepack|uploadpack|proxy|url|pushurl|vcs|push|mirror)$/,
  /^protocol\./,
  /^http\./,
  /^push\.default$/,
  /^remote\.pushdefault$/,
  /^branch\..+\.pushremote$/,
  /^(difftool|mergetool|sendemail|instaweb)\./,
  /^(web|help)\.browser$/,
  /^browser\./,
  /^ssh\./,
  /^safe\.directory$/,
];
const SAFE_CONFIG = [
  /^(color|advice|column|i18n|log|format|pretty|status|blame|grep|tag|versionsort|rerere|feature|index|pack|maintenance|rebase|commit|init)\./,
  /^diff\.(renames|algorithm|colormoved|colormovedws|noprefix|mnemonicprefix|relative|context|interhunkcontext|indentheuristic|statgraphwidth|wserrorhighlight|ignoresubmodules|suppressblankempty|submodule|orderfile|renamelimit|dirstat)$/,
  /^core\.(quotepath|abbrev|autocrlf|safecrlf|eol|whitespace|filemode|ignorecase|precomposeunicode|longpaths|compression|commentchar|commentstring|untrackedcache|preloadindex)$/,
  /^(user|author|committer)\.(name|email|useconfigonly)$/,
  /^merge\.(ff|conflictstyle|stat|log|renames|verbosity|renamelimit)$/,
  /^pull\.(ff|rebase)$/,
  /^fetch\.(prune|prunetags|parallel|writecommitgraph)$/,
  /^gc\.(auto|autodetach)$/,
];

/** Decision for setting a git config key (via -c, --config-env, clone --config, git config). */
export function judgeConfigKey(key, how) {
  const k = key.toLowerCase();
  if (DANGEROUS_CONFIG.some((re) => re.test(k)))
    return deny('git-config-exec', `${how} sets ${key}, which can run programs, redirect remotes or bypass hooks.`);
  if (SAFE_CONFIG.some((re) => re.test(k))) return ALLOW;
  return ask('git-config', `${how} sets ${key}; confirm this configuration change.`);
}

const GIT_ENV_DENY = /^GIT_(CONFIG|SSH|EXTERNAL_DIFF|EXEC_PATH|ASKPASS|PROXY_COMMAND|TEMPLATE_DIR)/;
const GIT_ENV_REPO =
  /^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|COMMON_DIR)$/;
const GIT_ENV_PROGRAM = /^GIT_(PAGER|EDITOR|SEQUENCE_EDITOR)$/;
const HARMLESS_PROGRAMS = new Set(['', 'cat', 'true', ':', 'less', 'more', 'less -R', 'less -FRX']);

/**
 * @param {Word[]} words argv starting with `git`
 * @param {{ readOnly: boolean, assignments: { name: string, value: string }[],
 *   implicitBranch: () => string | null, isWholeTree: (w: Word) => boolean,
 *   pathExists: (w: Word) => boolean, checkWrite: (w: Word, how: string) => import('./common.mjs').Decision,
 *   recursiveRead: (dirs: Word[], excludes: string[]) => import('./common.mjs').Decision }} env
 */
export function evaluateGit(words, env) {
  const v = new Verdict();
  let repoChanged = false;
  for (const a of env.assignments) {
    if (GIT_ENV_DENY.test(a.name))
      v.add(deny('git-config-exec', `${a.name} can make git run other programs or load config.`));
    else if (GIT_ENV_REPO.test(a.name)) repoChanged = true;
    else if (GIT_ENV_PROGRAM.test(a.name) && !HARMLESS_PROGRAMS.has(a.value.trim()))
      v.add(ask('git-config', `${a.name}=${excerpt(a.value)} runs a program from git.`));
  }
  const configs = [];
  let i = 1;
  while (i < words.length) {
    const t = words[i]?.text ?? '';
    if (t === '-c' || t === '--config-env') {
      configs.push(words[i + 1]?.text ?? '');
      i += 2;
      continue;
    }
    if (t.startsWith('--config-env=')) {
      configs.push(t.slice('--config-env='.length));
      i += 1;
      continue;
    }
    if (
      ['-C', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--attr-source', '--list-cmds'].includes(t)
    ) {
      if (t === '-C' || t === '--git-dir' || t === '--work-tree') repoChanged = true;
      i += 2;
      continue;
    }
    if (/^--(git-dir|work-tree)=/.test(t)) repoChanged = true;
    if (t.startsWith('--exec-path='))
      v.add(deny('git-config-exec', 'git --exec-path=... runs git subcommands from another directory.'));
    if (t.startsWith('-')) {
      i += 1;
      continue;
    }
    break;
  }
  for (const c of configs) v.add(judgeConfigKey(c.split('=')[0] ?? '', 'git -c'));
  const subWord = words[i];
  if (!subWord) return v.result;
  if (subWord.opaque) return v.add(ask('opaque-command', 'The git subcommand is only known at run time.')).result;
  const sub = subWord.text;
  const args = words.slice(i + 1);
  const scope = { ...env, implicitBranch: () => (repoChanged ? null : env.implicitBranch()) };
  v.add(judgeSubcommand(sub, args, scope));
  if (env.readOnly && !v.denied) {
    if (configs.length > 0 || env.assignments.some((a) => a.name.startsWith('GIT_')))
      v.add(deny('read-only-option', 'Read-only agent: git configuration overrides are not allowed.'));
    const reason = readOnlyViolation(sub, args);
    if (reason) v.add(deny('read-only-allowlist', `Read-only agent: ${reason}`));
  }
  return v.result;
}

const NO_VERIFY = 'Skipping git hooks (--no-verify / -n) is forbidden; fix the failing check instead.';

function judgeSubcommand(sub, args, env) {
  switch (sub) {
    case 'push':
      return judgePush(args, env);
    case 'commit': {
      const o = parseOpts(args, {
        valueShort: 'mFCct',
        optionalShort: 'Su',
        valueLong: [
          '--message',
          '--file',
          '--reuse-message',
          '--reedit-message',
          '--fixup',
          '--squash',
          '--author',
          '--date',
          '--template',
          '--trailer',
          '--pathspec-from-file',
        ],
      });
      if (o.flags.has('n') || o.has('--no-verify')) return deny('git-no-verify', NO_VERIFY);
      if (o.has('--amend')) return ask('git-review', 'git commit --amend rewrites the last commit.');
      return ALLOW;
    }
    case 'merge':
    case 'am': {
      const o = parseOpts(args, {
        valueShort: sub === 'merge' ? 'mFsX' : 'pC',
        valueLong: ['--message', '--file', '--strategy', '--strategy-option'],
      });
      if (o.has('--no-verify') || (sub === 'am' && o.flags.has('n'))) return deny('git-no-verify', NO_VERIFY);
      return ALLOW;
    }
    case 'reset': {
      const o = parseOpts(args, { valueLong: ['--pathspec-from-file'] });
      if (o.has('--hard', '--merge', '--keep'))
        return deny('git-history-rewrite', 'git reset --hard/--merge/--keep discards work. Ask the human owner first.');
      if (o.has('--soft')) return ask('git-review', 'git reset --soft moves the branch pointer.');
      const before = o.dashdash === -1 ? o.positionals : o.positionals.slice(0, o.dashdash);
      if (before.some((w) => /[~^]|^[0-9a-f]{7,40}$|^(ORIG_HEAD|FETCH_HEAD|MERGE_HEAD)$|^origin\/|@\{/.test(w.text)))
        return ask('git-review', 'git reset to another commit moves the branch pointer.');
      return ALLOW;
    }
    case 'clean': {
      const o = parseOpts(args, { valueShort: 'e', valueLong: ['--exclude'] });
      if ((o.flags.has('f') || o.has('--force')) && !(o.flags.has('n') || o.has('--dry-run')))
        return deny(
          'git-discard',
          'git clean -f deletes untracked files permanently. Use -n to preview; ask the human owner.',
        );
      return ALLOW;
    }
    case 'branch': {
      const o = parseOpts(args, {
        valueShort: 'u',
        valueLong: [
          '--set-upstream-to',
          '--contains',
          '--no-contains',
          '--merged',
          '--no-merged',
          '--points-at',
          '--sort',
          '--format',
        ],
      });
      if (o.flags.has('d') || o.flags.has('D') || o.has('--delete'))
        return deny('git-ref-delete', 'Deleting branches needs explicit human approval.');
      if (o.flags.has('f') || o.flags.has('M') || o.flags.has('C') || o.has('--force'))
        return deny('git-ref-delete', 'Forcing a branch reset, move or copy over an existing branch can lose commits.');
      if (o.flags.has('m') || o.has('--move')) return ask('git-review', 'Renaming a branch.');
      return ALLOW;
    }
    case 'tag': {
      const o = parseOpts(args, {
        valueShort: 'mFu',
        optionalShort: 'n',
        valueLong: [
          '--message',
          '--file',
          '--local-user',
          '--contains',
          '--no-contains',
          '--merged',
          '--no-merged',
          '--points-at',
          '--sort',
          '--format',
          '--cleanup',
        ],
      });
      if (o.flags.has('d') || o.has('--delete'))
        return deny('git-ref-delete', 'Deleting tags needs explicit human approval.');
      if (o.flags.has('f') || o.has('--force'))
        return deny('git-ref-delete', 'Moving an existing tag (--force) is forbidden.');
      return ALLOW;
    }
    case 'checkout':
      return judgeCheckout(args, env);
    case 'restore': {
      const o = parseOpts(args, { valueShort: 's', valueLong: ['--source', '--pathspec-from-file', '--conflict'] });
      const staged = o.flags.has('S') || o.has('--staged');
      const worktree = o.flags.has('W') || o.has('--worktree');
      if (staged && !worktree) return ALLOW;
      return judgeDiscardPaths(o.positionals, o.has('--pathspec-from-file'), env, 'git restore');
    }
    case 'switch': {
      const o = parseOpts(args, {
        valueShort: 'cC',
        valueLong: ['--create', '--force-create', '--orphan', '--conflict'],
      });
      if (o.flags.has('f') || o.has('--discard-changes', '--force'))
        return deny('git-discard', 'git switch --discard-changes/--force throws away local changes.');
      if (o.shortValue('C') !== undefined || o.has('--force-create'))
        return ask('git-review', 'git switch -C resets an existing branch.');
      return ALLOW;
    }
    case 'stash': {
      const action = args.find((w) => !w.text.startsWith('-'))?.text;
      if (action === 'drop' || action === 'clear')
        return deny('git-discard', `git stash ${action} deletes stashed work permanently.`);
      return ALLOW;
    }
    case 'rebase': {
      if (args.some((w) => w.text === '--abort' || w.text === '--quit')) return ALLOW;
      return deny('git-history-rewrite', 'git rebase rewrites history. Merge instead, or ask the human owner.');
    }
    case 'filter-branch':
    case 'filter-repo':
    case 'prune':
      return deny('git-history-rewrite', `git ${sub} rewrites or deletes history. Ask the human owner first.`);
    case 'reflog': {
      const action = args.find((w) => !w.text.startsWith('-'))?.text;
      if (action === 'expire' || action === 'delete')
        return deny('git-history-rewrite', 'Expiring reflog entries removes the safety net for lost commits.');
      return ALLOW;
    }
    case 'gc':
      if (args.some((w) => w.text.startsWith('--prune=')))
        return deny('git-history-rewrite', 'git gc --prune=<date> deletes unreachable commits early.');
      return ALLOW;
    case 'update-ref': {
      const o = parseOpts(args, { valueShort: 'm' });
      if (o.flags.has('d') || o.has('--stdin'))
        return deny('git-ref-delete', 'git update-ref -d/--stdin can delete refs.');
      return ask('git-review', 'git update-ref moves a ref directly.');
    }
    case 'symbolic-ref': {
      const o = parseOpts(args, { valueShort: 'm' });
      if (o.flags.has('d') || o.has('--delete')) return deny('git-ref-delete', 'Deleting a symbolic ref.');
      return o.positionals.length >= 2 ? ask('git-review', 'git symbolic-ref repoints a ref.') : ALLOW;
    }
    case 'pull': {
      const o = parseOpts(args, {
        valueShort: 'sXj',
        valueLong: [
          '--upload-pack',
          '--strategy',
          '--strategy-option',
          '--depth',
          '--deepen',
          '--shallow-since',
          '--shallow-exclude',
          '--refmap',
          '--jobs',
        ],
      });
      if (o.has('--no-verify')) return deny('git-no-verify', NO_VERIFY);
      if (o.has('--upload-pack')) return deny('git-exec-option', 'git pull --upload-pack runs an arbitrary program.');
      const rebase = o.flags.has('r') || o.longs.some((l) => longMatches(l.name, '--rebase') && l.value !== 'false');
      if (rebase)
        return ask(
          'git-review',
          'git pull --rebase rewrites local commits; the session instructions prefer fetch + merge.',
        );
      return judgeRemoteUrls(o.positionals);
    }
    case 'fetch':
    case 'ls-remote': {
      const o = parseOpts(args, {
        valueShort: 'j',
        valueLong: [
          '--upload-pack',
          '--depth',
          '--deepen',
          '--shallow-since',
          '--shallow-exclude',
          '--refmap',
          '--jobs',
          '--server-option',
          '--negotiation-tip',
          '--sort',
        ],
      });
      if (o.has('--upload-pack') || args.some((w) => w.text.startsWith('--exec')))
        return deny('git-exec-option', `git ${sub} --upload-pack runs an arbitrary program.`);
      return judgeRemoteUrls(o.positionals);
    }
    case 'clone': {
      const o = parseOpts(args, {
        valueShort: 'obucj',
        valueLong: [
          '--origin',
          '--branch',
          '--upload-pack',
          '--config',
          '--template',
          '--depth',
          '--reference',
          '--reference-if-able',
          '--separate-git-dir',
          '--jobs',
          '--filter',
          '--shallow-since',
          '--shallow-exclude',
          '--server-option',
          '--bundle-uri',
        ],
      });
      const v = new Verdict();
      if (o.shortValue('u') !== undefined || o.has('--upload-pack'))
        v.add(deny('git-exec-option', 'git clone --upload-pack runs an arbitrary program.'));
      for (const s of o.shortValues)
        if (s.ch === 'c') v.add(judgeConfigKey((s.value ?? '').split('=')[0] ?? '', 'git clone -c'));
      for (const l of o.longs)
        if (longMatches(l.name, '--config'))
          v.add(judgeConfigKey((l.value ?? '').split('=')[0] ?? '', 'git clone --config'));
      if (o.has('--template')) v.add(ask('git-review', 'git clone --template installs hooks from another directory.'));
      v.add(judgeRemoteUrls(o.positionals));
      return v.result;
    }
    case 'config':
      return judgeConfigCommand(args, env);
    case 'remote': {
      const action = args.find((w) => !w.text.startsWith('-'))?.text;
      if (action && ['add', 'set-url', 'rename', 'remove', 'rm', 'set-head', 'set-branches'].includes(action))
        return ask('git-review', `git remote ${action} changes where code is pushed and fetched.`);
      return ALLOW;
    }
    case 'submodule':
      return args.some((w) => w.text === 'foreach')
        ? ask('git-review', 'git submodule foreach runs a shell command in every submodule.')
        : ALLOW;
    case 'bisect':
      return args[0]?.text === 'run' ? ask('git-review', 'git bisect run executes a command repeatedly.') : ALLOW;
    case 'worktree': {
      const action = args.find((w) => !w.text.startsWith('-'))?.text;
      if (action === 'prune' || (action === 'remove' && args.some((w) => w.text === '-f' || w.text === '--force')))
        return ask('git-review', `git worktree ${action} can delete a worktree with uncommitted changes.`);
      return ALLOW;
    }
    case 'add': {
      const o = parseOpts(args, { valueLong: ['--chmod', '--pathspec-from-file'] });
      if (!(o.flags.has('f') || o.has('--force'))) return ALLOW;
      const broad =
        o.positionals.length === 0 ||
        o.positionals.some((w) => w.glob || w.opaque || env.isWholeTree(w) || w.text.endsWith('/'));
      return broad
        ? ask('git-review', 'git add --force on a directory or glob stages ignored files, which may include secrets.')
        : ALLOW;
    }
    case 'rm': {
      const o = parseOpts(args, { valueLong: ['--pathspec-from-file'] });
      if (o.has('--cached')) return ALLOW;
      if (!(o.flags.has('f') || o.has('--force'))) return ALLOW;
      if (o.flags.has('r') && o.positionals.some((w) => env.isWholeTree(w)))
        return deny('git-discard', 'git rm -rf on the whole tree deletes uncommitted work.');
      return ask('git-review', 'git rm --force deletes files with uncommitted changes.');
    }
    case 'diff':
    case 'log':
    case 'show':
    case 'whatchanged':
    case 'range-diff':
    case 'format-patch': {
      const o = parseOpts(args, {
        valueShort: sub === 'format-patch' ? 'o' : '',
        valueLong: ['--output', '--output-directory'],
      });
      if (o.has('--output')) return deny('git-unsafe-option', `git ${sub} --output writes an arbitrary file.`);
      if (o.has('--ext-diff')) return deny('git-unsafe-option', `git ${sub} --ext-diff runs an external program.`);
      const dir = o.shortValue('o') ?? o.value('--output-directory');
      if (dir !== undefined) return env.checkWrite({ text: dir, glob: false, opaque: false }, 'git format-patch -o');
      return ALLOW;
    }
    case 'grep': {
      const o = parseOpts(args, {
        valueShort: 'eABCfm',
        optionalShort: 'O',
        valueLong: ['--max-depth', '--threads', '--max-count', '--context', '--before-context', '--after-context'],
      });
      if (o.flags.has('O') || o.has('--open-files-in-pager'))
        return deny('git-unsafe-option', 'git grep -O/--open-files-in-pager runs a program on the results.');
      if (o.has('--no-index') && !o.has('--exclude-standard')) {
        const hasPattern = o.shortValue('e') !== undefined || o.shortValue('f') !== undefined;
        const dirs = hasPattern ? o.positionals : o.positionals.slice(1);
        return env.recursiveRead(dirs, []);
      }
      return ALLOW;
    }
    case 'archive': {
      const o = parseOpts(args, {
        valueShort: 'o',
        valueLong: ['--output', '--remote', '--exec', '--prefix', '--format', '--add-file', '--add-virtual-file'],
      });
      if (o.has('--exec')) return deny('git-exec-option', 'git archive --exec runs an arbitrary program.');
      const out = o.shortValue('o') ?? o.value('--output');
      return out !== undefined ? env.checkWrite({ text: out, glob: false, opaque: false }, 'git archive -o') : ALLOW;
    }
    case 'send-email':
    case 'imap-send':
    case 'credential':
    case 'credential-store':
    case 'credential-cache':
      return deny('git-external-effect', `git ${sub} sends mail or reads stored credentials.`);
    case 'difftool':
    case 'mergetool':
    case 'daemon':
    case 'instaweb':
    case 'http-push':
    case 'send-pack':
    case 'receive-pack':
    case 'upload-pack':
    case 'fast-import':
    case 'hook':
    case 'maintenance':
    case 'update-index':
    case 'read-tree':
    case 'checkout-index':
    case 'replace':
    case 'shell':
      return ask('git-review', `git ${sub} runs external programs or changes repository internals.`);
    default:
      return KNOWN_SAFE.has(sub)
        ? ALLOW
        : ask('git-review', `Unknown git subcommand or alias (${excerpt(sub)}); aliases can run anything.`);
  }
}

const KNOWN_SAFE = new Set([
  'status',
  'annotate',
  'blame',
  'ls-files',
  'ls-tree',
  'rev-parse',
  'rev-list',
  'describe',
  'shortlog',
  'cat-file',
  'merge-base',
  'name-rev',
  'for-each-ref',
  'show-ref',
  'show-branch',
  'count-objects',
  'check-ignore',
  'check-attr',
  'check-ref-format',
  'check-mailmap',
  'var',
  'version',
  'help',
  'column',
  'stripspace',
  'interpret-trailers',
  'hash-object',
  'mktree',
  'mktag',
  'write-tree',
  'commit-tree',
  'commit-graph',
  'multi-pack-index',
  'repack',
  'pack-objects',
  'index-pack',
  'unpack-objects',
  'verify-pack',
  'verify-commit',
  'verify-tag',
  'fsck',
  'cherry',
  'merge-file',
  'merge-tree',
  'sparse-checkout',
  'rerere',
  'diff-files',
  'diff-index',
  'diff-tree',
  'get-tar-commit-id',
  'init',
  'mv',
  'apply',
  'notes',
  'bundle',
  'cherry-pick',
  'revert',
  'request-pull',
]);

function judgeRemoteUrls(positionals) {
  for (const w of positionals) {
    if (/^ext::/i.test(w.text)) return deny('git-exec-option', 'The ext:: transport runs an arbitrary command.');
  }
  return ALLOW;
}

function judgeDiscardPaths(paths, fromFile, env, how) {
  if (fromFile) return ask('git-discard-path', `${how} --pathspec-from-file overwrites working-tree files.`);
  if (paths.some((w) => env.isWholeTree(w)))
    return deny('git-discard', `${how} on the whole tree discards all uncommitted changes. Ask the human owner first.`);
  if (paths.length === 0) return ALLOW;
  return ask(
    'git-discard-path',
    `${how} overwrites uncommitted changes in: ${excerpt(paths.map((w) => w.text).join(' '))}`,
  );
}

function judgeCheckout(args, env) {
  const o = parseOpts(args, { valueShort: 'bB', valueLong: ['--orphan', '--conflict', '--pathspec-from-file'] });
  if (o.flags.has('f') || o.has('--force'))
    return deny('git-discard', 'git checkout --force throws away local changes.');
  if (o.shortValue('B') !== undefined) return ask('git-review', 'git checkout -B resets an existing branch.');
  if (o.flags.has('p') || o.has('--patch'))
    return ask('git-discard-path', 'git checkout --patch discards selected changes.');
  if (o.dashdash !== -1)
    return judgeDiscardPaths(o.positionals.slice(o.dashdash), o.has('--pathspec-from-file'), env, 'git checkout');
  if (o.has('--pathspec-from-file'))
    return ask('git-discard-path', 'git checkout --pathspec-from-file overwrites files.');
  if (o.shortValue('b') !== undefined || o.has('--orphan')) return ALLOW;
  const [first, ...rest] = o.positionals;
  if (!first) return ALLOW;
  if (rest.length > 0)
    return judgeDiscardPaths(rest.concat(env.pathExists(first) ? [first] : []), false, env, 'git checkout');
  if (env.isWholeTree(first)) return judgeDiscardPaths([first], false, env, 'git checkout');
  if (o.has('--ours', '--theirs') || env.pathExists(first))
    return judgeDiscardPaths([first], false, env, 'git checkout');
  return ALLOW;
}

function judgeConfigCommand(args, env) {
  const o = parseOpts(args, {
    valueShort: 'f',
    valueLong: ['--file', '--blob', '--type', '--default', '--comment', '--value'],
  });
  const [first, ...rest] = o.positionals;
  const action = first?.text;
  const modern = [
    'get',
    'set',
    'unset',
    'list',
    'rename-section',
    'remove-section',
    'edit',
    'get-color',
    'get-colorbool',
  ];
  const readFlags =
    o.has('--get', '--get-all', '--get-regexp', '--get-urlmatch', '--list', '--get-color', '--get-colorbool') ||
    o.flags.has('l');
  let key;
  let write;
  if (action && modern.includes(action)) {
    write = ['set', 'unset', 'rename-section', 'remove-section', 'edit'].includes(action);
    key = rest[0]?.text;
  } else {
    write =
      o.has('--add', '--unset', '--unset-all', '--replace-all', '--rename-section', '--remove-section', '--edit') ||
      o.flags.has('e') ||
      (!readFlags && o.positionals.length >= 2);
    key = first?.text;
  }
  if (!write) return ALLOW;
  const v = new Verdict();
  if (o.has('--edit') || o.flags.has('e') || action === 'edit')
    v.add(ask('git-config', 'git config --edit opens the configuration in an editor.'));
  if (key) v.add(judgeConfigKey(key, 'git config'));
  if (o.has('--global', '--system') || o.shortValue('f') !== undefined || o.has('--file'))
    v.add(ask('git-config', 'Changing global, system or file-based git configuration.'));
  if (env.readOnly) v.add(deny('read-only-allowlist', 'Read-only agent: git config writes are not allowed.'));
  return v.result;
}

function judgePush(args, env) {
  const o = parseOpts(args, { valueShort: 'o', valueLong: ['--repo', '--receive-pack', '--exec', '--push-option'] });
  const v = new Verdict();
  if (o.has('--no-verify')) v.add(deny('git-no-verify', NO_VERIFY));
  if (o.has('--receive-pack', '--exec'))
    v.add(deny('git-push-exec', 'git push --receive-pack/--exec runs an arbitrary program.'));
  if (o.flags.has('f') || o.has('--force', '--force-with-lease', '--force-if-includes'))
    v.add(
      deny(
        'git-force-push',
        'Force push is forbidden. Push normally to your feature branch; never rewrite shared history.',
      ),
    );
  if (o.flags.has('d') || o.has('--delete'))
    v.add(deny('git-push-delete', 'Deleting remote branches or tags is forbidden without explicit human approval.'));
  if (o.has('--mirror', '--all', '--branches', '--prune'))
    v.add(deny('git-push-bulk', 'Pushing or pruning all refs at once is forbidden.'));
  if (v.denied) return v.result;
  if (o.has('--tags', '--follow-tags')) v.add(ask('git-push-review', 'Pushing tags.'));
  const positionals = [...o.positionals];
  const repoOpt = o.value('--repo');
  const remote = repoOpt !== undefined ? { text: repoOpt, glob: false, opaque: false } : positionals.shift();
  if (remote) {
    if (remote.opaque) v.add(ask('git-push-review', 'The push remote is only known at run time.'));
    else if (/^ext::/i.test(remote.text))
      v.add(deny('git-push-exec', 'The ext:: transport runs an arbitrary command.'));
    else if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(remote.text))
      v.add(ask('git-push-remote', `Push to a URL or path (${excerpt(remote.text)}) instead of a configured remote.`));
  }
  /** @type {(string | null)[]} */
  const targets = [];
  if (positionals.length === 0) targets.push(env.implicitBranch());
  for (const r of positionals) {
    if (r.opaque) {
      v.add(ask('git-push-review', 'The pushed refspec is only known at run time.'));
      continue;
    }
    const t = r.text;
    if (t.startsWith('+')) {
      v.add(deny('git-force-push', `Force push via a + refspec (${excerpt(t)}) is forbidden.`));
      continue;
    }
    if (t.includes('*')) {
      v.add(deny('git-push-bulk', 'Pattern refspecs push many refs at once.'));
      continue;
    }
    const colon = t.indexOf(':');
    if (colon === 0) {
      v.add(deny('git-push-delete', `Refspec ${excerpt(t)} deletes a remote ref.`));
      continue;
    }
    const src = colon === -1 ? t : t.slice(0, colon);
    const dst = colon === -1 ? src : t.slice(colon + 1) || src;
    targets.push(dst === 'HEAD' || dst === '@' ? env.implicitBranch() : dst);
  }
  for (const dst of targets) {
    if (dst === null) {
      v.add(
        ask('git-push-review', 'The destination branch is not known (detached HEAD, other directory or repository).'),
      );
      continue;
    }
    const name = dst.replace(/^refs\/heads\//, '').replace(/^heads\//, '');
    if (/^(refs\/)?tags\//.test(name)) v.add(ask('git-push-review', `Pushing a tag (${excerpt(name)}).`));
    else if (name.startsWith('refs/')) v.add(ask('git-push-review', `Pushing to a non-branch ref (${excerpt(name)}).`));
    else if (isProtectedBranch(name))
      v.add(
        deny(
          'git-push-protected',
          `Direct push to protected branch ${name} is forbidden. Use the assigned claude/* branch and a reviewed PR.`,
        ),
      );
    else if (!name.startsWith('claude/'))
      v.add(ask('git-push-unassigned', `Push to ${excerpt(name)}, which is not an assigned claude/* branch.`));
  }
  return v.result;
}

const RO_SUBCOMMANDS = new Set([
  'status',
  'log',
  'diff',
  'show',
  'blame',
  'annotate',
  'ls-files',
  'ls-tree',
  'rev-parse',
  'rev-list',
  'describe',
  'shortlog',
  'cat-file',
  'merge-base',
  'name-rev',
  'for-each-ref',
  'show-ref',
  'show-branch',
  'grep',
  'branch',
  'tag',
  'remote',
  'config',
  'stash',
  'reflog',
  'worktree',
  'count-objects',
  'check-ignore',
  'check-attr',
  'version',
  'help',
  'whatchanged',
  'range-diff',
  'diff-tree',
  'diff-index',
  'diff-files',
  'cherry',
  'verify-commit',
  'verify-tag',
]);

/** Extra limits for read-only agents (on top of the normal rules). Returns a reason or null. */
function readOnlyViolation(sub, args) {
  if (!RO_SUBCOMMANDS.has(sub)) return `git ${sub} is not a read-only subcommand.`;
  const texts = args.map((w) => w.text);
  const firstPositional = texts.find((t) => !t.startsWith('-'));
  if (['diff', 'grep'].includes(sub) && texts.includes('--no-index'))
    return `git ${sub} --no-index reads files outside the repository.`;
  if (sub === 'branch') {
    const o = parseOpts(args, {
      valueLong: ['--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort', '--format'],
    });
    const listing = o.flags.has('l') || o.has('--list');
    if (
      [...o.flags].some((f) => 'dDmMcCfu'.includes(f)) ||
      o.has('--set-upstream-to', '--unset-upstream', '--edit-description', '--delete', '--move', '--copy', '--force')
    )
      return 'git branch may only list branches.';
    if (o.positionals.length > 0 && !listing) return 'git branch may only list branches.';
  }
  if (sub === 'tag') {
    const listing = texts.includes('-l') || texts.includes('--list');
    if (texts.some((t) => /^-[a-zA-Z]*[dafsmFu]/.test(t) && !t.startsWith('--')) || (firstPositional && !listing))
      return 'git tag may only list tags.';
  }
  if (sub === 'remote' && firstPositional && !['show', 'get-url'].includes(firstPositional))
    return 'git remote may only be listed or shown.';
  if (sub === 'config') {
    const reads = ['--get', '--get-all', '--get-regexp', '--list', '-l', 'get', 'list'];
    if (!texts.some((t) => reads.includes(t))) return 'git config may only be read (--get, --list).';
  }
  if (sub === 'stash' && firstPositional && !['list', 'show'].includes(firstPositional))
    return 'git stash may only be listed or shown.';
  if (
    sub === 'reflog' &&
    firstPositional &&
    firstPositional !== 'show' &&
    !firstPositional.includes('@') &&
    firstPositional !== 'HEAD'
  )
    return 'git reflog may only be shown.';
  if (sub === 'worktree' && firstPositional !== 'list') return 'git worktree may only be listed.';
  return null;
}
