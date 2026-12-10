/**
 * Server-side redaction of free text before it is stored. Pattern based: it masks the identifiers
 * below and nothing else. Personal names, street addresses and free-form secrets are NOT detected,
 * so a redacted record is still treated as personal data and stays inside its workspace.
 */
export const REDACTION_VERSION = 1;

const RULES: readonly { label: string; pattern: RegExp; minDigits?: number }[] = [
  { label: '[email]', pattern: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { label: '[link]', pattern: /\b(?:https?:\/\/|www\.)\S+/gi },
  // IBAN-like: country code, check digits, then up to 30 alphanumerics (spaces allowed in groups).
  { label: '[account]', pattern: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{3,4}){3,8}\b/g },
  // Long unbroken tokens: API keys, hashes, session ids.
  { label: '[secret]', pattern: /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}\b/g },
  // Card, phone and id numbers: seven or more digits, with optional spaces, dots, dashes, brackets, plus.
  { label: '[number]', pattern: /(?<![\w])\+?\(?\d[\d ().-]{5,}\d(?![\w])/g, minDigits: 7 },
];

export interface RedactionResult {
  text: string;
  redactions: number;
}

export function redactText(input: string): RedactionResult {
  let text = input;
  let redactions = 0;
  for (const rule of RULES) {
    text = text.replace(rule.pattern, (match: string) => {
      if (rule.minDigits !== undefined && match.replace(/\D/g, '').length < rule.minDigits) return match;
      redactions += 1;
      return rule.label;
    });
  }
  return { text, redactions };
}
