import { createHash } from 'node:crypto';
import type { IndustryTemplate, ModuleManifest } from '@saas/module-sdk';

/** JSON with object keys sorted at every level, so equal content always has equal bytes. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The immutable part of a manifest: everything except the catalog status and the governance record. */
export type FunctionalManifest = Omit<ModuleManifest, 'identity' | 'governance'> & {
  identity: Omit<ModuleManifest['identity'], 'status'>;
};

export function splitManifest(m: ModuleManifest): {
  functional: FunctionalManifest;
  digest: string;
  status: ModuleManifest['identity']['status'];
  governance: ModuleManifest['governance'];
} {
  const { identity, governance, ...rest } = m;
  const { status, ...identityRest } = identity;
  const functional: FunctionalManifest = { ...rest, identity: identityRest };
  return { functional, digest: sha256Hex(canonicalJson(functional)), status, governance };
}

/** Rebuild the full manifest from the stored parts. */
export function joinManifest(
  functional: FunctionalManifest,
  status: ModuleManifest['identity']['status'],
  governance: ModuleManifest['governance'],
): ModuleManifest {
  return { ...functional, identity: { ...functional.identity, status }, governance };
}

export type FunctionalTemplate = Omit<IndustryTemplate, 'status'>;

export function splitTemplate(t: IndustryTemplate): {
  functional: FunctionalTemplate;
  digest: string;
  status: IndustryTemplate['status'];
} {
  const { status, ...functional } = t;
  return { functional, digest: sha256Hex(canonicalJson(functional)), status };
}
