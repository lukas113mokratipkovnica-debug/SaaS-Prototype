// Minimal POSIX-shell parser for policy evaluation. It is not a shell: it splits a command line
// into simple commands (argv after quote removal, assignments, redirections) and extracts nested
// command strings ($(...), backticks, <(...), subshells) so each can be judged separately.
// Constructs it cannot interpret are reported in `features`; callers decide how strict to be.
// Linear time: every character is visited a bounded number of times (no regex backtracking).

const SUBST = '\u0000';

/**
 * @typedef {{ op: string, fd: string, target: string, body?: string, quotedDelimiter?: boolean }} Redirect
 * @typedef {{ glob: boolean, brace: boolean }} WordFlags
 * @typedef {{ argv: string[], argvFlags: WordFlags[], assignments: string[], redirects: Redirect[], separator: string | null }} SimpleCommand
 * @typedef {{ commands: SimpleCommand[], nested: string[], features: Set<string> }} ParseResult
 */

// Words after which a `(` still opens a subshell (the command has not started yet).
const RESERVED_PREFIX = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', 'time', 'coproc']);

/** @returns {SimpleCommand} */
function newCommand(separator) {
  return { argv: [], argvFlags: [], assignments: [], redirects: [], separator };
}

/**
 * Find the index of the character that closes a construct opened just before `start`.
 * Respects quotes and nesting of the same pair. Returns -1 when unterminated.
 */
function scanBalanced(src, start, open, close) {
  let depth = 1;
  let i = start;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === "'") {
      const end = src.indexOf("'", i + 1);
      if (end === -1) return -1;
      i = end + 1;
      continue;
    }
    if (c === '"') {
      i += 1;
      while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
      if (i >= src.length) return -1;
      i += 1;
      continue;
    }
    if (c === '`') {
      i += 1;
      while (i < src.length && src[i] !== '`') i += src[i] === '\\' ? 2 : 1;
      if (i >= src.length) return -1;
      i += 1;
      continue;
    }
    if (c === open) depth += 1;
    else if (c === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

const HEX = /^[0-9A-Fa-f]$/;
const OCT = /^[0-7]$/;

/** Decode the body of an ANSI-C quoted string $'...' starting at `start`. */
function decodeAnsiC(src, start) {
  let j = start;
  let text = '';
  const simple = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
  while (j < src.length && src[j] !== "'") {
    if (src[j] !== '\\' || j + 1 >= src.length) {
      text += src[j];
      j += 1;
      continue;
    }
    const e = src[j + 1] ?? '';
    if (Object.hasOwn(simple, e)) {
      text += simple[/** @type {keyof typeof simple} */ (e)];
      j += 2;
    } else if (e === 'x' || e === 'u' || e === 'U') {
      const max = e === 'x' ? 2 : e === 'u' ? 4 : 8;
      let k = j + 2;
      while (k < src.length && k - (j + 2) < max && HEX.test(src[k] ?? '')) k += 1;
      const digits = src.slice(j + 2, k);
      if (digits === '') text += '\\' + e;
      else {
        const code = Number.parseInt(digits, 16);
        text += code <= 0x10ffff ? String.fromCodePoint(code) : '';
      }
      j = k;
    } else if (OCT.test(e)) {
      let k = j + 1;
      while (k < src.length && k - (j + 1) < 3 && OCT.test(src[k] ?? '')) k += 1;
      text += String.fromCharCode(Number.parseInt(src.slice(j + 1, k), 8) & 0xff);
      j = k;
    } else if (e === 'c' && j + 2 < src.length) {
      text += String.fromCharCode((src.charCodeAt(j + 2) ?? 0) & 0x1f);
      j += 3;
    } else {
      // \\ \' \" \? and unknown escapes: the character itself.
      text += e;
      j += 2;
    }
  }
  return { text, end: j };
}

const REDIRECT_OPS = ['&>>', '<<<', '<<-', '&>', '>>', '>|', '>&', '<&', '<<', '<>', '>', '<'];
const CONTROL_OPS = ['&&', '||', ';;', '|&', ';', '|', '&'];

/**
 * @param {string} src
 * @returns {ParseResult}
 */
export function parseShell(src) {
  /** @type {ParseResult} */
  const result = { commands: [], nested: [], features: new Set() };
  let cur = newCommand(null);
  /** @type {{ text: string, quoted: boolean, quotedFrom: number, glob: boolean, brace: boolean } | null} */
  let word = null;
  /** @type {{ op: string, fd: string } | null} */
  let pendingRedirect = null;
  /** @type {Redirect[]} */
  const pendingHeredocs = [];
  let i = 0;
  const n = src.length;

  const ensureWord = () => {
    if (word === null) word = { text: '', quoted: false, quotedFrom: Infinity, glob: false, brace: false };
    return word;
  };

  // Text whose characters are not subject to globbing or brace expansion (quoted, or expansions).
  const appendText = (text, quoted = false) => {
    const w = ensureWord();
    if (quoted && w.quotedFrom === Infinity) w.quotedFrom = w.text.length;
    w.text += text;
    if (quoted) w.quoted = true;
  };

  // One unquoted literal character: may be a glob or brace-expansion metacharacter.
  const appendUnquoted = (c) => {
    const w = ensureWord();
    w.text += c;
    if (c === '*' || c === '?' || c === '[') w.glob = true;
    else if (c === '{') w.brace = true;
  };

  const pushWord = () => {
    if (word === null) return;
    if (pendingRedirect) {
      /** @type {Redirect} */
      const redirect = { op: pendingRedirect.op, fd: pendingRedirect.fd, target: word.text };
      if (pendingRedirect.op === '<<' || pendingRedirect.op === '<<-') {
        redirect.quotedDelimiter = word.quoted;
        pendingHeredocs.push(redirect);
      }
      cur.redirects.push(redirect);
      pendingRedirect = null;
    } else {
      // NAME=value is an assignment when the NAME= part itself is unquoted (bash semantics:
      // APP_ENV="production" assigns, "APP_ENV"=production does not).
      const m = cur.argv.length === 0 ? /^[A-Za-z_][A-Za-z0-9_]*\+?=/.exec(word.text) : null;
      if (m && m[0].length <= word.quotedFrom) {
        cur.assignments.push(word.text);
      } else {
        cur.argv.push(word.text);
        cur.argvFlags.push({ glob: word.glob, brace: word.brace });
      }
    }
    word = null;
  };

  const endCommand = (separator) => {
    pushWord();
    if (pendingRedirect) {
      result.features.add('dangling_redirect');
      pendingRedirect = null;
    }
    if (cur.argv.length > 0 || cur.assignments.length > 0 || cur.redirects.length > 0) result.commands.push(cur);
    cur = newCommand(separator);
  };

  const atCommandPosition = () => word === null && cur.argv.every((w) => RESERVED_PREFIX.has(w));

  const readHeredocBodies = () => {
    // Called after a newline: consume one body per pending heredoc.
    while (pendingHeredocs.length > 0) {
      const redirect = pendingHeredocs.shift();
      if (!redirect) break;
      const lines = [];
      let terminated = false;
      while (i < n) {
        let end = src.indexOf('\n', i);
        if (end === -1) end = n;
        const line = src.slice(i, end);
        i = end + 1;
        const candidate = redirect.op === '<<-' ? line.replace(/^\t+/, '') : line;
        if (candidate === redirect.target) {
          terminated = true;
          break;
        }
        lines.push(line);
      }
      redirect.body = lines.join('\n');
      if (!terminated) result.features.add('unterminated_heredoc');
      if (!redirect.quotedDelimiter) {
        // Unquoted delimiter: the body undergoes expansion, so $(...) inside it executes.
        extractSubstitutions(redirect.body, result);
      }
    }
  };

  // Dollar constructs shared by unquoted and double-quoted contexts. Returns the new index.
  const handleDollar = (inDoubleQuotes) => {
    const next = src[i + 1];
    if (next === '(' && src[i + 2] === '(') {
      const end = scanBalanced(src, i + 3, '(', ')');
      if (end === -1 || src[end + 1] !== ')') {
        // Not arithmetic after all: $( (subshell) ...) is a command substitution.
        const subEnd = scanBalanced(src, i + 2, '(', ')');
        if (subEnd === -1) {
          result.features.add('unterminated');
          appendText(src.slice(i), inDoubleQuotes);
          return n;
        }
        result.nested.push(src.slice(i + 2, subEnd));
        result.features.add('command_substitution');
        appendText(SUBST, inDoubleQuotes);
        return subEnd + 1;
      }
      result.features.add('arithmetic');
      // Arithmetic can contain command substitutions: $(( $(cmd) + 1 )).
      extractSubstitutions(src.slice(i + 3, end), result);
      appendText(SUBST, inDoubleQuotes);
      return end + 2;
    }
    if (next === '(') {
      const end = scanBalanced(src, i + 2, '(', ')');
      if (end === -1) {
        result.features.add('unterminated');
        appendText(src.slice(i), inDoubleQuotes);
        return n;
      }
      result.nested.push(src.slice(i + 2, end));
      result.features.add('command_substitution');
      appendText(SUBST, inDoubleQuotes);
      return end + 1;
    }
    if (next === '{') {
      const end = scanBalanced(src, i + 2, '{', '}');
      if (end === -1) {
        result.features.add('unterminated');
        appendText(src.slice(i), inDoubleQuotes);
        return n;
      }
      const inner = src.slice(i + 2, end);
      extractSubstitutions(inner, result);
      result.features.add('parameter_expansion');
      appendText('${' + inner + '}', inDoubleQuotes);
      return end + 1;
    }
    if (!inDoubleQuotes && next === "'") {
      const decoded = decodeAnsiC(src, i + 2);
      if (decoded.end >= n) result.features.add('unterminated');
      appendText(decoded.text, true);
      return decoded.end + 1;
    }
    if (!inDoubleQuotes && next === '"') {
      // $"..." (locale translation) behaves like "...".
      return i + 1;
    }
    if (next !== undefined && /[A-Za-z0-9_?$!#@*-]/.test(next)) {
      let j = i + 1;
      if (/[A-Za-z_]/.test(next)) {
        while (j < n && /[A-Za-z0-9_]/.test(src[j] ?? '')) j += 1;
      } else {
        j += 1;
      }
      result.features.add('parameter_expansion');
      appendText(src.slice(i, j), inDoubleQuotes);
      return j;
    }
    appendText('$', inDoubleQuotes);
    return i + 1;
  };

  while (i < n) {
    const c = src[i];

    // Line continuation.
    if (c === '\\' && src[i + 1] === '\n') {
      i += 2;
      continue;
    }
    if (c === '\\') {
      if (i + 1 < n) appendText(src[i + 1] ?? '', true);
      i += 2;
      continue;
    }
    if (c === "'") {
      const end = src.indexOf("'", i + 1);
      if (end === -1) {
        result.features.add('unterminated');
        appendText(src.slice(i + 1), true);
        i = n;
        continue;
      }
      appendText(src.slice(i + 1, end), true);
      i = end + 1;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      appendText('', true);
      let closed = false;
      while (j < n) {
        const d = src[j];
        if (d === '"') {
          closed = true;
          j += 1;
          break;
        }
        if (d === '\\') {
          const e = src[j + 1];
          if (e === '$' || e === '`' || e === '"' || e === '\\') {
            appendText(e, true);
            j += 2;
          } else if (e === '\n') {
            j += 2;
          } else {
            appendText('\\', true);
            j += 1;
          }
          continue;
        }
        if (d === '$') {
          i = j;
          j = handleDollar(true);
          continue;
        }
        if (d === '`') {
          const end = src.indexOf('`', j + 1);
          if (end === -1) {
            result.features.add('unterminated');
            j = n;
            break;
          }
          result.nested.push(src.slice(j + 1, end));
          result.features.add('backtick');
          appendText(SUBST, true);
          j = end + 1;
          continue;
        }
        appendText(d ?? '', true);
        j += 1;
      }
      if (!closed) result.features.add('unterminated');
      i = j;
      continue;
    }
    if (c === '$') {
      i = handleDollar(false);
      continue;
    }
    if (c === '`') {
      const end = src.indexOf('`', i + 1);
      if (end === -1) {
        result.features.add('unterminated');
        i = n;
        continue;
      }
      result.nested.push(src.slice(i + 1, end));
      result.features.add('backtick');
      appendText(SUBST);
      i = end + 1;
      continue;
    }
    if (c === '#' && word === null) {
      const end = src.indexOf('\n', i);
      i = end === -1 ? n : end;
      continue;
    }
    if (c === '\n') {
      endCommand(';');
      i += 1;
      readHeredocBodies();
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      pushWord();
      i += 1;
      continue;
    }
    // Process substitution <(...) / >(...)
    if ((c === '<' || c === '>') && src[i + 1] === '(') {
      const end = scanBalanced(src, i + 2, '(', ')');
      if (end === -1) {
        result.features.add('unterminated');
        i = n;
        continue;
      }
      result.nested.push(src.slice(i + 2, end));
      result.features.add('process_substitution');
      appendText(SUBST);
      i = end + 1;
      continue;
    }
    // Subshell where a command may start (also after if/then/do/while/!/{).
    if (c === '(' && atCommandPosition()) {
      const end = scanBalanced(src, i + 1, '(', ')');
      if (end === -1) {
        result.features.add('unterminated');
        i = n;
        continue;
      }
      result.nested.push(src.slice(i + 1, end));
      result.features.add('subshell');
      i = end + 1;
      continue;
    }
    // Redirections, including a leading fd number (2>, 2>&1).
    if (c === '<' || c === '>' || (c === '&' && src[i + 1] === '>')) {
      let fd = '';
      if (word !== null && !word.quoted && /^[0-9]+$/.test(word.text)) {
        fd = word.text;
        word = null;
      } else {
        pushWord();
      }
      if (pendingRedirect) result.features.add('dangling_redirect');
      const op = REDIRECT_OPS.find((candidate) => src.startsWith(candidate, i));
      if (op) {
        pendingRedirect = { op, fd };
        i += op.length;
        continue;
      }
    }
    const control = CONTROL_OPS.find((candidate) => src.startsWith(candidate, i));
    if (control) {
      if (control === '&') result.features.add('background');
      endCommand(control);
      i += control.length;
      continue;
    }
    appendUnquoted(c ?? '');
    i += 1;
  }
  endCommand(null);
  if (pendingHeredocs.length > 0) result.features.add('unterminated_heredoc');
  return result;
}

/** Pull $(...) and backtick substitutions out of text that bash expands (heredoc bodies, ${...}). */
function extractSubstitutions(text, result) {
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2;
      continue;
    }
    if (text[i] === '$' && text[i + 1] === '(' && text[i + 2] !== '(') {
      const end = scanBalanced(text, i + 2, '(', ')');
      if (end === -1) {
        result.features.add('unterminated');
        return;
      }
      result.nested.push(text.slice(i + 2, end));
      result.features.add('command_substitution');
      i = end + 1;
      continue;
    }
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end === -1) {
        result.features.add('unterminated');
        return;
      }
      result.nested.push(text.slice(i + 1, end));
      result.features.add('backtick');
      i = end + 1;
      continue;
    }
    i += 1;
  }
}

export const SUBSTITUTION_MARKER = SUBST;

// Words that never are the executed program at the start of a command.
const SKIPPED_KEYWORDS = new Set([
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'do',
  'done',
  'while',
  'until',
  'esac',
  '!',
  '{',
  '}',
  ']]',
]);

/**
 * Index of the executed program in argv, skipping shell keywords, function-definition headers
 * (`f() {`, `function f {`) and case patterns (`a)`). Returns -1 for pure control-structure
 * headers (`for x in ...`, `select`, `[[ ... ]]`, `case x in`) that run no program themselves.
 * @param {string[]} argv
 */
export function commandStart(argv) {
  let k = 0;
  while (k < argv.length) {
    const w = argv[k] ?? '';
    if (w === 'for' || w === 'select' || w === '[[') return -1;
    if (w === 'case') {
      const inIdx = argv.indexOf('in', k + 1);
      if (inIdx === -1) return -1;
      k = inIdx + 1;
      continue;
    }
    if (w === 'function') {
      k += 2;
      if (argv[k] === '()') k += 1;
      continue;
    }
    if (w === 'coproc') {
      k += argv[k + 2] === '{' ? 2 : 1;
      continue;
    }
    if (argv[k + 1] === '()') {
      k += 2;
      continue;
    }
    if (/^[^\s()]+\(\)$/.test(w)) {
      k += 1;
      continue;
    }
    // Case pattern such as `a)`, `(a|b)` or `*)`: a real program name never ends in `)`.
    if (w.endsWith(')') && w !== ')') {
      k += 1;
      continue;
    }
    if (SKIPPED_KEYWORDS.has(w)) {
      k += 1;
      continue;
    }
    return k;
  }
  return -1;
}

/**
 * Backward-compatible helper: argv from the executed program on, or null.
 * @param {string[]} argv
 */
export function commandWords(argv) {
  const k = commandStart(argv);
  return k === -1 ? null : argv.slice(k);
}
