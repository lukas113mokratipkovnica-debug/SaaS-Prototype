import type { BashOptions, FileOptions } from './policy.mjs';

type Expected = 'allow' | 'deny' | 'ask';
export const CASE_OPTIONS: Readonly<BashOptions & FileOptions>;
export const bashCases: [string, Expected, string?][];
export const readOnlyCases: [string, Expected, string?][];
export const fileCases: [string, string, string, Expected, string?][];
export const agentFileCases: [string, string, string, Expected, string?][];
export const agentBashCases: [string, string, Expected, string?][];
