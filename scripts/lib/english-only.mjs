// English-only check (Amendment V2.2, FD-0015, ADR-0019). English (`en`) is the only supported
// application language. This scanner finds what would contradict that in platform-owned files:
//
//   locale-code     a Croatian or Slovenian locale code as a string literal (`'hr'`, "sl-SI", ...)
//   foreign-letters letters that occur in Croatian or Slovenian but not in English (č ć đ š ž) in
//                   source, configuration, SQL or test files
//   language-rule   a documentation or instruction line that still requires hr/sl/multilingual
//                   support ("hr, sl, en", "HR/SL/EN", "localized (hr")
//
// Out of scope: preserved historical documents and verbatim Founder records (docs/specifications,
// docs/coordination), lockfiles, and lines that say the old requirement is superseded.
// A line that must hold such text on purpose (for example a test proving that a non-English
// input still gets an English answer) carries the marker `english-only: allow <reason>`.
// Dependency-free: it runs before installs and from the unit tests.

const SKIP_PREFIXES = ['docs/specifications/', 'docs/coordination/', 'node_modules/'];
// The scanner itself and its fixtures hold the patterns on purpose.
const SKIP_FILES = new Set(['pnpm-lock.yaml', 'scripts/lib/english-only.mjs', 'tests/unit/english-only.test.ts']);
/**
 * Developer tooling that reads the Founder's own prompts (often Croatian) to rate task effort.
 * It is not part of the application and produces no user-facing text (FI-0024, FI-0025).
 */
const TOOLING_EXCEPTIONS = new Set(['.claude/hooks/lib/effort.mjs', '.claude/hooks/selftest.mjs']);

/**
 * Applied migrations are history and are never edited. Each entry names the later migration that
 * supersedes its language rule; only the listed rule is skipped in that file.
 */
const SUPERSEDED_MIGRATIONS = new Map([
  // locale IN ('hr', 'sl', 'en') is narrowed to 'en' by 20270108230000_f4_english_only_locale.sql.
  ['database/migrations/20261230090000_f4_digital_workforce.sql', 'locale-code'],
]);

const CODE = /\.(?:[cm]?[jt]sx?|json|sql|ya?ml|toml|html|css)$/;
const DOCS = /\.(?:md|mdx|txt)$/;

const LOCALE_CODE = /(['"`])(?:hr|sl|hr[-_]HR|sl[-_]SI|hrv|slv)\1/;
const FOREIGN_LETTERS = /[čćđšžČĆĐŠŽ]/;
const LANGUAGE_RULE =
  /\b(?:hr|sl)\s*[,/]\s*(?:sl|en)\b|\bHR\/SL\b|locali[sz]ed\s*\(\s*hr\b|\bCroatian\s*(?:and|\/|,)\s*Slovenian\s+(?:UI|locali[sz]ation|interface)/i;
const ALLOWED_LINE = /english-only:\s*allow|supersed|Amendment V2\.2|FD-001[45]|ADR-0019|originally/i;

/**
 * @param {string} path repository-relative path with forward slashes
 * @param {string} content file content
 * @returns {{ path: string, line: number, rule: string, text: string }[]}
 */
export function scanFile(path, content) {
  if (SKIP_FILES.has(path) || TOOLING_EXCEPTIONS.has(path)) return [];
  if (SKIP_PREFIXES.some((prefix) => path.startsWith(prefix))) return [];
  const isCode = CODE.test(path);
  const isDoc = DOCS.test(path);
  if (!isCode && !isDoc) return [];
  const found = [];
  content.split('\n').forEach((text, index) => {
    if (ALLOWED_LINE.test(text)) return;
    const hit = (rule) => {
      if (SUPERSEDED_MIGRATIONS.get(path) === rule) return;
      found.push({ path, line: index + 1, rule, text: text.trim().slice(0, 160) });
    };
    if (isCode && LOCALE_CODE.test(text)) hit('locale-code');
    if (isCode && FOREIGN_LETTERS.test(text)) hit('foreign-letters');
    if (LANGUAGE_RULE.test(text)) hit('language-rule');
  });
  return found;
}

/**
 * @param {{ path: string, content: string }[]} files
 */
export function scanFiles(files) {
  return files.flatMap((file) => scanFile(file.path, file.content));
}
