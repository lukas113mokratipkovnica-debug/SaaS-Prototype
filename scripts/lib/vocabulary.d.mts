export interface VocabularySource {
  id: string;
  title: string;
  originUrl: string;
  licenseSpdx: string;
  licenseVerified: boolean;
  sha256: string;
  language: 'en';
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
