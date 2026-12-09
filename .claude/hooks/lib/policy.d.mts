export type Decision =
  | { decision: 'allow'; rule?: undefined; reason?: undefined }
  | { decision: 'deny' | 'ask'; rule: string; reason: string };

export interface BashOptions {
  cwd?: string;
  projectDir?: string;
  home?: string;
  currentBranch?: string | null;
  readOnly?: boolean;
  agentType?: string;
  writeScope?: ((abs: string) => boolean) | null;
  listDir?: (dir: string) => string[] | null;
}

export interface FileOptions {
  cwd?: string;
  projectDir?: string;
  home?: string;
  agentType?: string;
  resolveRealPath?: boolean;
}

export const READ_ONLY_AGENTS: Set<string>;
export function agentWriteScope(agentType: string | undefined, projectDir?: string): ((abs: string) => boolean) | null;
export function evaluateBash(command: unknown, options?: BashOptions): Decision;
export function evaluateBashReadOnly(command: unknown, options?: BashOptions): Decision;
export function findSecrets(content: string): string[];
export function evaluateFileTool(tool: string, input: Record<string, unknown>, options?: FileOptions): Decision;
export function evaluateFile(tool: string, filePath: string, content: string, options?: FileOptions): Decision;
