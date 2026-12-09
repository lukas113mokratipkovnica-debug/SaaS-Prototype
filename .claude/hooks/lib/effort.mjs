// Task-effort router (FI-0024): a dependency-free heuristic that rates how demanding a prompt is,
// so a simple request can run at `medium` while the session stays at `max` for real work.
//
// Claude Code hooks cannot set the effort level. A skill's `effort` frontmatter can, for the rest
// of the turn (docs: code.claude.com/docs/en/skills.md). So the UserPromptSubmit hook only tells
// Claude which effort skill to load first: `effort-medium` or `effort-max`.
//
// The heuristic fails toward quality: anything not clearly simple keeps the session level.
// Prompts here are often Croatian, so the patterns match Croatian as well as English input.

/** Unicode-aware word pattern: `\b` and `\w` in JS regexes are ASCII-only (Croatian š, č, ž...). */
function w(source) {
  const unicode = source
    .replaceAll(String.raw`\w`, String.raw`[\p{L}\p{N}_]`)
    .replaceAll(
      String.raw`\b`,
      String.raw`(?:(?<![\p{L}\p{N}_])(?=[\p{L}\p{N}_])|(?<=[\p{L}\p{N}_])(?![\p{L}\p{N}_]))`,
    );
  return new RegExp(unicode, 'iu');
}

/** Work that deserves deep reasoning: each match adds weight. */
const HEAVY = [
  [
    w(
      String.raw`\b(security|secur\w*|vulnerab\w*|exploit|auth\w*|oauth|oidc|session|csrf|xss|injection|sigurnos\w*|ranjiv\w*)\b`,
    ),
    3,
    'security',
  ],
  [
    w(
      String.raw`\b(rls|tenant\w*|tenancy|isolation|permission\w*|privileg\w*|authoriz\w*|izolacij\w*|ovlast\w*|dozvol\w*)\b`,
    ),
    3,
    'tenancy or permissions',
  ],
  [
    w(String.raw`\b(migration\w*|schema|database|postgres\w*|sql|index\w*|migracij\w*|baz\w* podataka|shem\w*)\b`),
    2,
    'database',
  ],
  [w(String.raw`\b(architect\w*|design|adr|boundar\w*|arhitektur\w*|dizajn\w*)\b`), 2, 'architecture'],
  [
    w(String.raw`\b(concurren\w*|race|deadlock|lock\w*|idempot\w*|transaction\w*|outbox|retry|transakcij\w*)\b`),
    3,
    'concurrency or transactions',
  ],
  [w(String.raw`\b(refactor\w*|rewrite|redesign|restructur\w*|preradi|prepravi|refaktor\w*)\b`), 2, 'refactor'],
  [w(String.raw`\b(review|audit|pregled\w*|revizij\w*|provjer\w* sigurnost\w*)\b`), 2, 'review'],
  [
    w(String.raw`\b(debug\w*|bug|crash\w*|failing|fails|broken|flaky|regression|ne radi|puca|gre[sš]k\w*|bug\w*)\b`),
    2,
    'debugging',
  ],
  [w(String.raw`\b(performance|optimi[sz]\w*|latency|scal\w*|brzin\w*|performans\w*|skalir\w*)\b`), 2, 'performance'],
  [
    w(
      String.raw`\b(implement\w*|build|feature|module|endpoint|route|api|write|create|add|tool|script|hook|implementir\w*|izgradi|napravi\w*|napi[sš]\w*|dodaj\w*|kreiraj\w*|alat\w*|skript\w*|modul\w*|popravi\w*|fix)\b`,
    ),
    1,
    'implementation',
  ],
  [w(String.raw`\b(phase|faz[aeiu]|f[0-9]\b|gate|release|deploy\w*|promot\w*)\b`), 2, 'phase or release work'],
  [w(String.raw`\b(billing|payment\w*|money|invoice\w*|pla[cć]anj\w*|naplat\w*|ra[cč]un\w*)\b`), 3, 'billing or money'],
  [w(String.raw`\b(test\w*|coverage|e2e|playwright|integration)\b`), 1, 'tests'],
];

/** Signs of a small, contained request: each match subtracts weight. */
const LIGHT = [
  [
    w(String.raw`\b(typo|rename|spelling|format\w*|whitespace|comment|komentar\w*|preimenuj|tipfeler)\b`),
    2,
    'cosmetic change',
  ],
  [
    w(
      String.raw`\b(what is|what's|where is|how many|status|explain|show me|[sš]to je|gdje je|koliko|obja[sš]ni|poka[zž]i|izlistaj)\b`,
    ),
    1,
    'question or lookup',
  ],
  [w(String.raw`\b(translate|prevedi|summar\w*|sa[zž]mi|sa[zž]etak)\b`), 1, 'translation or summary'],
];

/** Whole-prompt replies that carry no new task of their own. */
const ACKNOWLEDGEMENT =
  /^(da|ne|ok|okay|yes|no|thanks|thank you|hvala|super|dobro|u redu|uredu|moze|može|nemoj|stop|stani)[.!? ]*$/iu;

/** Continuation of earlier work: keep whatever effort that work had. */
const CONTINUATION = /^(nastavi|continue|go on|keep going|dalje|idemo|ajde|resume)(?![\p{L}\p{N}_])/iu;

export const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const rank = (level) => LEVELS.indexOf(level);

/**
 * Rate a prompt.
 * @param {string} prompt
 * @returns {{ level: 'medium' | 'max' | null, score: number, reasons: string[] }} `null` = keep the session level
 */
export function assessPrompt(prompt) {
  if (typeof prompt !== 'string') return { level: null, score: 0, reasons: ['no prompt'] };
  const text = prompt.trim();
  // Explicit override by the user wins.
  if (/(^|\s)#max\b/i.test(text)) return { level: 'max', score: 99, reasons: ['#max override'] };
  if (/(^|\s)#medium\b/i.test(text)) return { level: 'medium', score: -99, reasons: ['#medium override'] };
  if (text === '' || text.startsWith('/')) return { level: null, score: 0, reasons: ['slash command or empty'] };
  if (CONTINUATION.test(text)) return { level: null, score: 0, reasons: ['continuation of earlier work'] };
  if (ACKNOWLEDGEMENT.test(text)) return { level: 'medium', score: -3, reasons: ['short acknowledgement'] };

  let score = 0;
  const reasons = [];
  for (const [pattern, weight, reason] of HEAVY) {
    if (pattern.test(text)) {
      score += weight;
      reasons.push(`+${weight} ${reason}`);
    }
  }
  for (const [pattern, weight, reason] of LIGHT) {
    if (pattern.test(text)) {
      score -= weight;
      reasons.push(`-${weight} ${reason}`);
    }
  }
  const words = text.split(/\s+/).length;
  if (words > 150) {
    score += 3;
    reasons.push('+3 long request');
  } else if (words > 60) {
    score += 2;
    reasons.push('+2 detailed request');
  } else if (words <= 12 && !reasons.some((r) => r.startsWith('+'))) {
    score -= 1;
    reasons.push('-1 short request with no work signal');
  }
  if (/```|\bat .+:\d+:\d+\)|Error:|Traceback/.test(text)) {
    score += 2;
    reasons.push('+2 code or stack trace');
  }
  const steps = (text.match(/^\s*(\d+[.)]|[-*])\s+/gm) ?? []).length;
  if (steps >= 3) {
    score += 2;
    reasons.push(`+2 ${String(steps)} listed steps`);
  }

  if (score >= 3) return { level: 'max', score, reasons };
  if (score <= 0) return { level: 'medium', score, reasons };
  return { level: null, score, reasons }; // unclear: keep the session level
}

/**
 * The instruction for this turn, or null when the current level already fits.
 * Only ever lowers to `medium` or raises to `max`.
 * @param {string} prompt
 * @param {string | undefined} currentLevel the session effort the hook input reports
 */
export function routeEffort(prompt, currentLevel) {
  const assessment = assessPrompt(prompt);
  const { level } = assessment;
  if (level === null) return { ...assessment, skill: null };
  const current = rank(currentLevel ?? '');
  if (level === 'medium' && current !== -1 && current <= rank('medium')) return { ...assessment, skill: null };
  if (level === 'max' && current === rank('max')) return { ...assessment, skill: null };
  return { ...assessment, skill: level === 'max' ? 'effort-max' : 'effort-medium' };
}
