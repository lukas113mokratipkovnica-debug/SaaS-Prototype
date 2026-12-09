export type Decision =
  | { decision: 'allow'; rule?: undefined; reason?: undefined }
  | { decision: 'deny' | 'ask'; rule: string; reason: string };
export function splitSegments(command: string): string[];
export function evaluateBash(command: string): Decision;
export function evaluateBashReadOnly(command: string): Decision;
export function findSecrets(content: string): string[];
export function evaluateFile(tool: string, filePath: string, content: string): Decision;
