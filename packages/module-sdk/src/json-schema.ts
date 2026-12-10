import { z } from 'zod';
import { ModuleManifestSchema } from './manifest.js';
import { IndustryTemplateSchema } from './template.js';

/**
 * JSON Schema (draft 2020-12) of the manifest and template contracts, generated from the zod
 * schemas so there is one source. It describes the shape for editors and external tooling; the
 * cross-checks (permission references, role ceilings, status evidence) run only in
 * `validateManifest` and `validateTemplate`.
 */
export function manifestJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(ModuleManifestSchema, { target: 'draft-2020-12', io: 'input' });
}

export function templateJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(IndustryTemplateSchema, { target: 'draft-2020-12', io: 'input' });
}
