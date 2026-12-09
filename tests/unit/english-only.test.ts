// English-only policy (Amendment V2.2, ADR-0019): the supported-locale contract and a scan of every
// tracked file for Croatian or Slovenian locale codes, letters and language requirements.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { DEFAULT_LOCALE, LocaleSchema, SUPPORTED_LOCALES } from '@saas/contracts';
import { describe, expect, it } from 'vitest';
import { scanFile, scanFiles } from '../../scripts/lib/english-only.mjs';

describe('supported locales', () => {
  it('are exactly English', () => {
    expect(SUPPORTED_LOCALES).toEqual(['en']);
    expect(DEFAULT_LOCALE).toBe('en');
    expect(LocaleSchema.safeParse('en').success).toBe(true);
    for (const other of ['hr', 'sl', 'de', 'en-US', '']) expect(LocaleSchema.safeParse(other).success).toBe(false);
  });
});

describe('english-only scanner', () => {
  it('finds locale codes, Croatian or Slovenian letters and language requirements', () => {
    const rules = (path: string, content: string) => scanFile(path, content).map((v) => v.rule);
    expect(rules('src/a.ts', "export const LANGUAGES = ['hr', 'sl', 'en'] as const;")).toEqual(['locale-code']);
    expect(rules('src/a.ts', 'locale: z.enum([\'en\', "sl-SI"])')).toEqual(['locale-code']);
    expect(rules('src/a.ts', "const title = 'Narudžba potvrđena';")).toEqual(['foreign-letters']);
    expect(rules('db/m.sql', "CHECK (locale IN ('hr', 'sl', 'en'))")).toEqual(['locale-code']);
    expect(rules('docs/x.md', '- User-facing UI is localized (hr, sl, en).')).toEqual(['language-rule']);
    expect(rules('docs/x.md', 'Model quality for HR/SL/EN is unmeasured.')).toEqual(['language-rule']);
  });

  it('accepts English content, superseded notes, marked lines and preserved records', () => {
    expect(scanFile('src/a.ts', "export const SUPPORTED_LOCALES = ['en'] as const;")).toEqual([]);
    expect(scanFile('src/a.ts', "const hr = 'hour'; // a variable named hr is fine")).toEqual([]);
    expect(scanFile('docs/x.md', 'The hr/sl/en UI rule is superseded by Amendment V2.2.')).toEqual([]);
    expect(scanFile('tests/x.test.ts', "message: 'Trebam šišanje', // english-only: allow non-English input")).toEqual(
      [],
    );
    expect(scanFile('docs/specifications/plan.md', 'lokalizacija HR/SL/EN')).toEqual([]);
    expect(scanFile('docs/coordination/founder-commands/FOUNDER_INBOX.md', '"Nema hrvatskog"')).toEqual([]);
    expect(scanFile('image.png', 'š')).toEqual([]);
    // An applied migration is history; the later migration narrows the rule.
    expect(scanFile('database/migrations/20261230090000_f4_digital_workforce.sql', "CHECK (locale IN ('hr'))")).toEqual(
      [],
    );
    expect(scanFile('database/migrations/20270101000000_other.sql', "CHECK (locale IN ('hr'))")).toHaveLength(1);
  });

  it('finds nothing in the repository', () => {
    const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      encoding: 'utf8',
    })
      .split('\0')
      .filter(Boolean);
    const files = tracked.flatMap((path) => {
      try {
        return [{ path, content: readFileSync(path, 'utf8') }];
      } catch {
        return [];
      }
    });
    expect(files.length).toBeGreaterThan(50);
    expect(scanFiles(files)).toEqual([]);
  });
});
