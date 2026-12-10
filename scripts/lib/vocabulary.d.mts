export interface VocabularySource {
  id: string;
  title: string;
  originUrl: string;
  licenseSpdx: string;
  licenseVerified: boolean;
  sha256: string;
  language: 'en';
  kind?: 'words' | 'spelling-pairs' | 'translation-pairs' | 'text-sections';
  targetLanguage?: 'de' | 'es' | 'ro' | 'hr'; // english-only: allow FI-0066 approved product languages
  harvested?: boolean;
  note?: string;
  verifiedFrom?: string;
  verifiedOn?: string;
}
export interface ImportResult {
  source: string;
  words: number;
  inserted: number;
  invalid: number;
  blocked: number;
  duplicates: number;
}
export interface QueryClient {
  query(sql: string, values?: unknown[]): Promise<{ rowCount: number | null }>;
}
export function sha256(data: string | Uint8Array): string;
export function checkSource(source: unknown): VocabularySource;
export function parseBlocklist(text: string): Set<string>;
export function selectWords(
  buffer: Buffer,
  blocklist: Set<string>,
): { words: string[]; invalid: number; blocked: number; duplicates: number };
export function importVocabulary(
  client: QueryClient,
  source: VocabularySource,
  buffer: Buffer,
  blocklist: Set<string>,
): Promise<ImportResult>;
export interface SpellingImportResult {
  source: string;
  pairs: number;
  inserted: number;
  invalid: number;
  excluded: number;
  blocked: number;
  duplicates: number;
}
export function parseSpellingExclusions(text: string): Set<string>;
export function selectSpellingPairs(
  buffer: Buffer,
  blocklist: Set<string>,
  exclusions: Set<string>,
): {
  pairs: { british: string; american: string }[];
  invalid: number;
  excluded: number;
  blocked: number;
  duplicates: number;
};
export function importSpellingPairs(
  client: QueryClient,
  source: VocabularySource,
  buffer: Buffer,
  blocklist: Set<string>,
  exclusions: Set<string>,
): Promise<SpellingImportResult>;
export function selectTranslationPairs(
  buffer: Buffer,
  blocklist: Set<string>,
  targetLanguage: string,
): { pairs: { source: string; target: string }[]; invalid: number; blocked: number; duplicates: number };
export function importTranslationPairs(
  client: QueryClient,
  source: VocabularySource,
  buffer: Buffer,
  blocklist: Set<string>,
): Promise<Omit<SpellingImportResult, 'excluded'>>;
export function selectTextSections(buffer: Buffer): {
  sections: { topic: string; body: string; sha256: string }[];
  skipped: number;
  duplicates: number;
};
export function importTextSections(
  client: QueryClient,
  source: VocabularySource,
  buffer: Buffer,
): Promise<{ source: string; sections: number; inserted: number; skipped: number; duplicates: number }>;
