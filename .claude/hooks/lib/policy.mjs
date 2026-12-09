// Pure policy functions shared by the PreToolUse guard hooks.
// No dependencies: hooks must run before `pnpm install` has happened.
// These rules are defense in depth. They are NOT the security boundary:
// branch protection, CI, and least-privilege credentials are.

const PROTECTED_BRANCHES = ['main', 'master', 'production', 'release'];

/** Split a shell command into simple segments on ; && || | and newlines. */
export function splitSegments(command) {
  return command
    .split(/\|\||&&|;|\||\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Normalize whitespace so `git   push  -f` matches the same as `git push -f`. */
function norm(s) {
  return s.replace(/\s+/g, ' ').trim();
}

const BASH_DENY_RULES = [
  {
    id: 'git-force-push',
    test: (c) => /\bgit\b.*\bpush\b.*(\s--force(?!-with-lease)\b|\s-f\b|\s--force-with-lease\b|\s\+\S+)/.test(c),
    reason: 'Force push is forbidden. Push normally to your feature branch; never rewrite shared history.',
  },
  {
    id: 'git-push-protected',
    test: (c) =>
      /\bgit\b.*\bpush\b/.test(c) && PROTECTED_BRANCHES.some((b) => new RegExp(`(\\s|:)${b}(\\s|$)`).test(c)),
    reason: 'Direct push to a protected branch is forbidden. Use the assigned claude/* branch and a reviewed PR.',
  },
  {
    id: 'git-push-delete',
    test: (c) => /\bgit\b.*\bpush\b.*(\s--delete\b|\s-d\b|\s:\S+)/.test(c),
    reason: 'Deleting remote branches or tags is forbidden without explicit human approval.',
  },
  {
    id: 'git-history-rewrite',
    test: (c) =>
      /\bgit\b.*\b(reset\s+--hard|clean\s+-[a-z]*f|filter-branch|filter-repo|rebase\b|branch\s+-D|tag\s+-d|update-ref\s+-d|reflog\s+expire|gc\s+--prune=now)/.test(
        c,
      ),
    reason: 'Destructive or history-rewriting git operation blocked. Ask the human owner first.',
  },
  {
    id: 'git-checkout-discard',
    test: (c) => /\bgit\b.*\b(checkout|restore)\b.*\s(--\s+)?\.(\s|$)/.test(c),
    reason: 'Discarding all working-tree changes is blocked; it can destroy uncommitted work.',
  },
  {
    id: 'git-no-verify',
    test: (c) => /\bgit\b.*\s--no-verify\b/.test(c),
    reason: 'Skipping git hooks (--no-verify) is forbidden; fix the failing check instead.',
  },
  {
    id: 'rm-rf-dangerous',
    test: (c) =>
      /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|-r\s+-f|-f\s+-r)\b[^]*?(\s\/(\s|$|\*)|\s~\/?(\s|$)|\s\.(\s|$)|\s\.\.(\s|$)|\s\$HOME\b|\s\*(\s|$)|\.git\b)/.test(
        c,
      ),
    reason: 'Recursive force delete of root, home, repository root, wildcard, or .git is blocked.',
  },
  {
    id: 'sql-destructive',
    test: (c) =>
      /\b(drop\s+(database|schema|table|role|owned)|truncate\s+(table\s+)?\w|delete\s+from\s+\w+\s*(;|$|")|alter\s+role\s+\w+\s+.*\bbypassrls\b|alter\s+table\s+\w+.*\bdisable\s+row\s+level\s+security)/i.test(
        c,
      ),
    reason:
      'Destructive SQL or RLS weakening from the shell is blocked. Use a reviewed migration; data deletion needs human approval.',
  },
  {
    id: 'dbmate-drop',
    test: (c) => /\bdbmate\b.*\b(drop|rollback|down)\b/.test(c),
    reason: 'dbmate drop/rollback is destructive. Ask the human owner first.',
  },
  {
    id: 'remote-script-exec',
    test: (c) =>
      /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/.test(c) ||
      /\b(ba|z)?sh\s+<\s*\(\s*(curl|wget)\b/.test(c) ||
      /\bnpx\s+-y\b/.test(c),
    reason:
      'Executing remote scripts (curl|sh, npx -y) is forbidden. Inspect and pin dependencies through the lockfile.',
  },
  {
    id: 'production-target',
    test: (c) =>
      /\b(APP_ENV|NODE_ENV)=production\b/.test(c) ||
      /\b(kubectl|helm|tofu|terraform)\b.*\b(apply|delete|destroy|upgrade|install)\b/.test(c) ||
      /--context[= ]\S*prod/i.test(c),
    reason: 'Production-targeted or infrastructure-mutating commands are blocked in the development environment.',
  },
  {
    id: 'secret-exfil',
    test: (c) =>
      /\b(cat|less|more|head|tail|bat|xxd|base64|cp|scp)\b[^|;&]*(\s|\/)\.env(\.(?!example\b)[\w.-]+)?(\s|$)/.test(c) ||
      /\b(printenv|env)\s*(\||$)/.test(c) ||
      (/\.(pem|p12|pfx|key)\b/.test(c) && /\b(cat|base64|curl|scp)\b/.test(c)),
    reason: 'Reading or dumping secret material (.env, private keys, full environment) is blocked.',
  },
  {
    id: 'permission-bypass',
    test: (c) => /--dangerously-skip-permissions|bypassPermissions/.test(c),
    reason: 'Permission bypass is forbidden in this repository.',
  },
  {
    id: 'chmod-world',
    test: (c) => /\bchmod\b.*\b(777|a\+w|o\+w)\b/.test(c),
    reason: 'World-writable permissions are blocked.',
  },
];

/**
 * Evaluate a Bash command against deny rules.
 * @returns {{decision: 'deny', rule: string, reason: string} | {decision: 'allow'}}
 */
export function evaluateBash(command) {
  if (typeof command !== 'string' || command.trim() === '') return { decision: 'allow' };
  const full = norm(command);
  const candidates = [full, ...splitSegments(command).map(norm)];
  for (const rule of BASH_DENY_RULES) {
    if (candidates.some((c) => rule.test(c))) {
      return { decision: 'deny', rule: rule.id, reason: rule.reason };
    }
  }
  return { decision: 'allow' };
}

// Read-only mode: used by review/audit subagents. Allowlist of command heads.
const READ_ONLY_HEADS = [
  /^git (status|log|diff|show|blame|ls-files|ls-tree|rev-parse|branch( --list| -a| -r|$)|remote -v|grep|shortlog|cat-file|describe)\b/,
  /^(ls|cat|head|tail|wc|grep|rg|find|tree|stat|file|du|sort|uniq|cut|tr|jq|diff|sha256sum|pwd|echo|which|date)\b/,
  /^sed -n\b/,
  /^(pnpm|npm) (run )?(lint|typecheck|test|format:check|verify|audit|ls|list|why|outdated|view|info)\b/,
  /^pnpm (-r |--recursive )?(exec )?(vitest run|tsc --noEmit|eslint|prettier --check)\b/,
  /^node \.claude\/hooks\//,
  /^(gh api) (-X GET )?\S+$/,
  /^(gitleaks|osv-scanner|semgrep|trivy|syft|grype) /,
  /^(psql) .*-c "?\s*(select|explain|\\d)/i,
];

const WRITE_INDICATORS = /(^|[^0-9&])>(?!&|\s*\/dev\/null)|\btee\b|\bsed\s+-i\b|\bxargs\b.*\b(rm|mv|cp)\b/;

/** Evaluate a Bash command in read-only mode (allowlist). */
export function evaluateBashReadOnly(command) {
  const base = evaluateBash(command);
  if (base.decision === 'deny') return base;
  const segments = splitSegments(command).map(norm);
  for (const seg of segments) {
    if (WRITE_INDICATORS.test(seg)) {
      return {
        decision: 'deny',
        rule: 'read-only-write',
        reason: `Read-only agent: output redirection or in-place edit is not allowed (${seg}).`,
      };
    }
    if (!READ_ONLY_HEADS.some((re) => re.test(seg))) {
      return {
        decision: 'deny',
        rule: 'read-only-allowlist',
        reason: `Read-only agent: command not in the read-only allowlist (${seg}).`,
      };
    }
  }
  return { decision: 'allow' };
}

// ---------------------------------------------------------------------------
// File policy

const SECRET_FILE_PATTERNS = [
  /(^|\/)\.env$/,
  /(^|\/)\.env\.(?!example$)[\w.-]+$/,
  /\.(pem|p12|pfx|jks|keystore)$/,
  /(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/,
  /(^|\/)(secrets?|credentials)(\/|\.json$|\.ya?ml$)/,
  /(^|\/)\.npmrc$/,
];

// Paths whose modification changes the security posture: require explicit human confirmation.
const SECURITY_SENSITIVE_PATTERNS = [
  /(^|\/)\.claude\/settings(\.local)?\.json$/,
  /(^|\/)\.claude\/hooks\//,
  /(^|\/)\.github\/workflows\//,
  /(^|\/)\.github\/CODEOWNERS$/,
  /(^|\/)security\//,
  /(^|\/)database\/bootstrap\//,
  /(^|\/)docs\/SECURITY\.md$/,
];

const SECRET_CONTENT_PATTERNS = [
  { id: 'private-key', re: /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY( BLOCK)?-----/ },
  { id: 'aws-access-key', re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'github-token', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b/ },
  { id: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { id: 'openai-key', re: /\bsk-(proj-)?[A-Za-z0-9]{32,}\b/ },
  { id: 'stripe-live-key', re: /\b(sk|rk)_live_[A-Za-z0-9]{16,}\b/ },
  { id: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  {
    id: 'url-credentials',
    re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:(?!\$\{|<|\*\*\*|changeme|password@|\[)[^\s@/]{8,}@[^\s]+/i,
  },
];

/** Return ids of secret-looking patterns found in content. */
export function findSecrets(content) {
  if (typeof content !== 'string' || content.length === 0) return [];
  return SECRET_CONTENT_PATTERNS.filter((p) => p.re.test(content)).map((p) => p.id);
}

/**
 * Evaluate a file tool call.
 * @param {string} tool  Read | Write | Edit | MultiEdit | NotebookEdit
 * @param {string} filePath  path (absolute or relative)
 * @param {string} content  new content (Write) or replacement text (Edit)
 */
export function evaluateFile(tool, filePath, content) {
  const p = String(filePath ?? '').replace(/\\/g, '/');
  if (SECRET_FILE_PATTERNS.some((re) => re.test(p))) {
    return {
      decision: 'deny',
      rule: 'secret-file',
      reason: `Access to secret material (${p}) is blocked. Use .env.example for variable names only.`,
    };
  }
  if (tool === 'Read') return { decision: 'allow' };
  const secrets = findSecrets(content);
  if (secrets.length > 0) {
    return {
      decision: 'deny',
      rule: 'secret-content',
      reason: `Content looks like it contains a secret (${secrets.join(', ')}). Never commit credentials; reference a secret manager instead.`,
    };
  }
  if (SECURITY_SENSITIVE_PATTERNS.some((re) => re.test(p))) {
    return {
      decision: 'ask',
      rule: 'security-sensitive',
      reason: `${p} controls the security posture. A human must confirm this change.`,
    };
  }
  return { decision: 'allow' };
}
