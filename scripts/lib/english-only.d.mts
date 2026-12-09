export interface LanguageViolation {
  path: string;
  line: number;
  rule: 'locale-code' | 'foreign-letters' | 'language-rule';
  text: string;
}

export function scanFile(path: string, content: string): LanguageViolation[];
export function scanFiles(files: { path: string; content: string }[]): LanguageViolation[];
