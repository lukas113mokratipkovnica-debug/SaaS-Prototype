export interface DirectDependency {
  path: string;
  field: string;
  name: string;
  spec: string;
}
export interface DependencyFinding extends DirectDependency {
  rule: 'exact-pin' | 'unrecorded';
  message: string;
}
export function collectDependencies(manifests: { path: string; json: Record<string, unknown> }[]): DirectDependency[];
export function tableRows(markdown: string): string[][];
export function checkDependencies(deps: DirectDependency[], integrations: string): DependencyFinding[];
