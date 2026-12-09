// SQL checks for statements passed to psql or embedded in inline code. Schema and role changes
// belong in reviewed migrations; from the shell they are asked about or denied. Linear-time:
// the text is normalized once and only simple regexes run over bounded statements.

import { ALLOW, Verdict, ask, deny, excerpt } from './common.mjs';

/**
 * Lowercase, drop comments outside string literals, drop identifier quotes, collapse whitespace,
 * and split into statements on `;` outside quotes.
 * @returns {{ text: string, statements: string[] }}
 */
export function normalizeSql(text) {
  const statements = [];
  let cur = '';
  let space = true;
  let i = 0;
  const n = text.length;
  const emit = (s) => {
    cur += s.toLowerCase();
    space = false;
  };
  const blank = () => {
    if (!space) {
      cur += ' ';
      space = true;
    }
  };
  while (i < n) {
    const c = text[i] ?? '';
    if (c === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? n : end;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      blank();
      continue;
    }
    if (c === "'") {
      let j = i + 1;
      while (j < n) {
        if (text[j] === "'" && text[j + 1] === "'") j += 2;
        else if (text[j] === "'") break;
        else j += 1;
      }
      emit(text.slice(i, Math.min(j + 1, n)));
      i = j + 1;
      continue;
    }
    if (c === '$') {
      const m = /^\$[A-Za-z_]*\$/.exec(text.slice(i, i + 64));
      if (m) {
        const end = text.indexOf(m[0], i + m[0].length);
        const stop = end === -1 ? n : end + m[0].length;
        emit(text.slice(i, stop).replace(/\s+/g, ' '));
        i = stop;
        continue;
      }
    }
    if (c === '"') {
      i += 1;
      continue;
    }
    if (c === ';') {
      statements.push(cur.trim());
      cur = '';
      space = true;
      i += 1;
      continue;
    }
    if (/\s/.test(c)) {
      blank();
      i += 1;
      continue;
    }
    emit(c);
    i += 1;
  }
  statements.push(cur.trim());
  const kept = statements.filter((s) => s !== '');
  return { text: kept.join('; '), statements: kept };
}

const DROP_RE =
  /\bdrop (?:table|schema|database|view|materialized view|role|user|group|owned|policy|function|procedure|routine|trigger|index|sequence|type|extension|publication|subscription|server|tablespace|aggregate|domain|rule|event trigger|foreign table|foreign data wrapper|column|constraint|default|not null|collation|conversion|language|operator|cast|statistics|text search|transform|access method|user mapping)\b/;
const ROLE_STMT_RE = /\b(?:alter|create) (?:role|user|group)\b/;
const ROLE_ATTR_RE = /\b(?:superuser|bypassrls|createrole|createdb|replication)\b/;
const GRANT_ROLE_RE = /\bgrant ([a-z_][a-z0-9_$]*(?:, ?[a-z_][a-z0-9_$]*)*) to\b/g;
const SERVER_ACCESS_RE =
  /\b(?:pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_file_write|lo_import|lo_export|dblink_exec|dblink_connect|dblink)\b/;
const DDL_START_RE =
  /^(?:create|alter|comment on|grant|revoke|security label|reassign owned|import foreign schema|cluster|vacuum|reindex|refresh materialized view|lock|load|set role|set session authorization|reset session authorization|reset role)\b/;
const TAUTOLOGIES = new Set([
  'true',
  '(true)',
  'notfalse',
  '1',
  '1=1',
  '(1=1)',
  '0=0',
  "'1'='1'",
  '1<>0',
  'true=true',
  'nullisnull',
]);

function isTautology(afterWhere) {
  let expr = afterWhere.slice(0, 200);
  for (const stop of [' returning ', ' order by ', ' limit ']) {
    const k = expr.indexOf(stop);
    if (k !== -1) expr = expr.slice(0, k);
  }
  let compact = expr.replace(/\s+/g, '');
  // Drop closing parentheses that belong to an enclosing construct, e.g. a CTE.
  const count = (ch) => compact.split(ch).length - 1;
  while (compact.endsWith(')') && count(')') > count('(')) compact = compact.slice(0, -1);
  if (TAUTOLOGIES.has(compact)) return true;
  if (/^(true|1=1)or/.test(compact)) return true;
  const m = /^([a-z_][a-z0-9_.]*)=([a-z_][a-z0-9_.]*)$/.exec(compact);
  return m !== null && m[1] === m[2];
}

const DANGEROUS_ROLE = (r) =>
  r === 'postgres' || r.startsWith('pg_') || r.startsWith('app_') || r.includes('superuser') || r.endsWith('_admin');

/** Mass-deletion and mass-update checks for one statement. */
function checkDataLoss(s) {
  const del = s.search(/\bdelete from\b/);
  if (del !== -1) {
    const rest = s.slice(del);
    const w = rest.search(/\bwhere\b/);
    if (w === -1 || isTautology(rest.slice(w + 6))) return 'DELETE without a restrictive WHERE';
  }
  const upd = /\bupdate [a-z0-9_.$]+(?: (?:as )?[a-z0-9_]+)? set\b/g;
  let m;
  while ((m = upd.exec(s)) !== null) {
    if (s.slice(Math.max(0, m.index - 3), m.index) === 'do ') continue; // ON CONFLICT DO UPDATE SET
    const rest = s.slice(m.index);
    const w = rest.search(/\bwhere\b/);
    if (w === -1 || isTautology(rest.slice(w + 6))) return 'UPDATE without a restrictive WHERE';
  }
  return null;
}

/** psql meta-commands: shell escapes are evaluated, file and program access is asked about. */
function checkPsqlMeta(raw, evaluateShell) {
  const v = new Verdict();
  const metaRe = /\\(!|[a-z_]+)/gi;
  let m;
  while ((m = metaRe.exec(raw)) !== null) {
    const name = (m[1] ?? '').toLowerCase();
    const lineEnd = raw.indexOf('\n', m.index);
    const rest = raw.slice(m.index + m[0].length, lineEnd === -1 ? raw.length : lineEnd).trim();
    if (name === '!') {
      v.add(rest ? evaluateShell(rest) : ask('sql-meta', 'psql \\! opens an interactive shell.'));
      v.add(ask('sql-meta', `psql shell escape: \\! ${excerpt(rest)}`));
    } else if (['o', 'out', 'g', 'w', 'write'].includes(name) && rest.startsWith('|')) {
      v.add(evaluateShell(rest.slice(1)));
      v.add(ask('sql-meta', `psql pipes output to a shell command: ${excerpt(rest)}`));
    } else if (
      [
        'o',
        'out',
        'w',
        'write',
        'copy',
        'i',
        'ir',
        'include',
        'include_relative',
        'setenv',
        'cd',
        'gexec',
        's',
      ].includes(name) ||
      name.startsWith('lo_') ||
      (name === 'g' && rest !== '')
    ) {
      v.add(ask('sql-meta', `psql \\${name} reads or writes files, sets the environment or runs generated SQL.`));
    }
  }
  return v.result;
}

/**
 * Judge SQL text run from the shell (psql -c, heredocs) or embedded in inline code.
 * @param {string} raw
 * @param {(script: string) => import('./common.mjs').Decision} evaluateShell
 * @param {{ inline?: boolean }} [opts] inline: SQL found inside program code (no statement-start DDL ask)
 */
export function checkSql(raw, evaluateShell, opts = {}) {
  const v = new Verdict();
  if (typeof raw !== 'string' || raw.trim() === '') return ALLOW;
  if (!opts.inline) v.add(checkPsqlMeta(raw, evaluateShell));
  const { text, statements } = normalizeSql(raw);
  const drop = DROP_RE.exec(text);
  if (drop)
    v.add(deny('sql-destructive', `Destructive SQL (${drop[0]}) is blocked from the shell; use a reviewed migration.`));
  if (/\btruncate\b/.test(text)) v.add(deny('sql-destructive', 'TRUNCATE is blocked from the shell.'));
  if (/\b(?:disable row level security|no force row level security)\b/.test(text))
    v.add(deny('sql-privilege', 'Weakening row-level security is forbidden.'));
  if (/\b(?:to|from) program\b/.test(text) || SERVER_ACCESS_RE.test(text))
    v.add(deny('sql-server-access', 'Server-side file or program access from SQL is blocked.'));
  for (const s of statements) {
    const loss = checkDataLoss(s);
    if (loss) v.add(deny('sql-destructive', `${loss} is blocked: ${excerpt(s)}`));
    if (ROLE_STMT_RE.test(s)) {
      if (ROLE_ATTR_RE.test(s)) v.add(deny('sql-privilege', `Granting role attributes is forbidden: ${excerpt(s)}`));
      else if (s.includes('set app.'))
        v.add(deny('sql-privilege', `Persisting tenant context on a role is forbidden: ${excerpt(s)}`));
      else v.add(ask('sql-ddl', `Role change outside the bootstrap: ${excerpt(s)}`));
    }
    if (/\balter database\b/.test(s) && s.includes('set app.'))
      v.add(deny('sql-privilege', `Persisting tenant context on a database is forbidden: ${excerpt(s)}`));
    GRANT_ROLE_RE.lastIndex = 0;
    let g;
    while ((g = GRANT_ROLE_RE.exec(s)) !== null) {
      const roles = (g[1] ?? '').split(/, ?/);
      if (roles.some(DANGEROUS_ROLE))
        v.add(deny('sql-privilege', `Granting a privileged role is forbidden: ${excerpt(s)}`));
      else v.add(ask('sql-ddl', `Role membership change: ${excerpt(s)}`));
    }
    if (/\b(?:create|alter) policy\b|\bowner to\b|\bsecurity definer\b/.test(s))
      v.add(ask('sql-ddl', `Policy, ownership or SECURITY DEFINER change: ${excerpt(s)}`));
    if (/\bdo (?:\$|'|language\b)|\bexecute\b/.test(s))
      v.add(ask('sql-dynamic', `Dynamic SQL cannot be checked: ${excerpt(s)}`));
    if (/^copy\b/.test(s) && !/\b(?:to stdout|from stdin)\b/.test(s))
      v.add(ask('sql-server-access', `COPY to or from a server file: ${excerpt(s)}`));
    if (!opts.inline && DDL_START_RE.test(s))
      v.add(ask('sql-ddl', `Schema or privilege change from the shell; prefer a migration: ${excerpt(s)}`));
    if (v.denied) break;
  }
  return v.result;
}

const READ_ONLY_META = new Set([
  'd',
  'da',
  'db',
  'dc',
  'dd',
  'dd+',
  'de',
  'des',
  'det',
  'deu',
  'dew',
  'df',
  'dg',
  'di',
  'dl',
  'dl+',
  'dm',
  'dn',
  'do',
  'dp',
  'drds',
  'ds',
  'dt',
  'dt+',
  'du',
  'dv',
  'dx',
  'dy',
  'l',
  'z',
  'conninfo',
  'x',
  'timing',
  'pset',
  'echo',
  'encoding',
  'sf',
  'sv',
  'a',
  't',
  'h',
  'f',
  'c',
  'connect',
]);
const WRITE_WORDS =
  /\b(?:insert|update|delete|merge|truncate|drop|alter|create|grant|revoke|copy|call|do|execute|perform|set_config|nextval|setval|into|refresh|vacuum|analyze|analyse|cluster|reindex|lock|notify|listen|prepare|deallocate|discard|reset|set|commit|rollback|begin|savepoint|release|import|load|security|comment|reassign|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_switch_wal|pg_advisory_lock|pg_advisory_xact_lock|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|dblink|lo_import|lo_export|lo_unlink|lo_create|pg_sleep)\b/;

/** True only for SELECT/SHOW/EXPLAIN-style statements and catalogue meta-commands. */
export function isReadOnlySql(raw) {
  if (typeof raw !== 'string') return false;
  const metaRe = /\\([a-z!?+]+)/gi;
  let m;
  while ((m = metaRe.exec(raw)) !== null) {
    if (!READ_ONLY_META.has((m[1] ?? '').toLowerCase()) && m[1] !== '?') return false;
  }
  const withoutMeta = raw.replace(/\\[a-z!?+]+[^\n]*/gi, '');
  const { statements } = normalizeSql(withoutMeta);
  for (const s of statements) {
    if (!/^(?:select|with|show|explain|table|values)\b/.test(s)) return false;
    if (WRITE_WORDS.test(s)) return false;
  }
  return true;
}
