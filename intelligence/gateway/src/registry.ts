import { z } from 'zod';

/**
 * Model registry (spec §12, Model Factory M0). One entry per immutable model artifact: provider,
 * exact upstream revision, artifact digest, verified licence, languages, tool capability, limits,
 * processing scope, health and evaluation status. The registry is data (`models/registry.json`),
 * reviewed like code; the router only picks from it and never invents a model.
 */
export const MODEL_STATUSES = ['candidate', 'approved', 'retired', 'blocked'] as const;
export type ModelStatus = (typeof MODEL_STATUSES)[number];

/**
 * Where a request's data is processed. A fallback may move to an equal or stricter scope, never to
 * a looser one (spec §12: fallback must not change data residency or reach an unapproved provider).
 */
export const PROCESSING_SCOPES = ['local', 'eu_hosted', 'external'] as const;
export type ProcessingScope = (typeof PROCESSING_SCOPES)[number];
const SCOPE_RANK: Record<ProcessingScope, number> = { local: 0, eu_hosted: 1, external: 2 };
export function scopeAllows(allowed: ProcessingScope, actual: ProcessingScope): boolean {
  return SCOPE_RANK[actual] <= SCOPE_RANK[allowed];
}

/**
 * Languages the platform asks a model to work in. English is the only application language
 * (Amendment V2.2, ADR-0019); it matches `SUPPORTED_LOCALES` in `@saas/contracts`.
 */
export const LANGUAGES = ['en'] as const;
export type Language = (typeof LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'en';

/**
 * A model artifact is a plain file name: it becomes a path under the download directory and a URL
 * segment in `models/fetch-local-models.sh`, so it may not contain a path separator, `..`, a
 * leading dot, whitespace or control characters (review finding F-13). The script checks the same.
 */
export const ARTIFACT_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const ArtifactFileName = z
  .string()
  .regex(ARTIFACT_FILE_NAME)
  .refine((name) => !name.includes('..'), 'artifact file name may not contain ".."');

const ModelEntrySchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9.:-]{1,80}$/),
    provider: z.enum(['llama_cpp', 'vllm', 'ollama', 'openai_compatible']),
    upstream: z
      .object({
        repository: z.url(),
        revision: z.string().regex(/^[0-9a-f]{40}$/),
        baseModel: z.string().min(1),
        baseRevision: z.string().regex(/^[0-9a-f]{40}$/),
        artifact: ArtifactFileName,
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        sizeBytes: z.number().int().positive(),
        quantization: z.string().min(1),
      })
      .strict()
      // null only for models that were never downloaded (status `blocked`) or are served by a
      // hosted API (`hosted`), where no artifact is ours to pin.
      .nullable(),
    // A model served by a hosted, OpenAI-compatible API, paid per use (FI-0062). The endpoint is
    // reviewed data like the rest of the registry; the API key is never stored here.
    hosted: z
      .object({
        service: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
        baseUrl: z.url().refine((u) => u.startsWith('https://') && u.endsWith('/'), 'https base URL ending in /'),
        servedModel: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{1,120}$/),
      })
      .strict()
      .optional(),
    license: z.object({ spdx: z.string().min(1), verifiedFrom: z.url(), verifiedOn: z.iso.date() }).strict(),
    parametersB: z.number().positive(),
    tiers: z.array(z.number().int().min(1).max(5)).min(1),
    languages: z.array(z.enum(LANGUAGES)).min(1),
    toolCalling: z.boolean(),
    contextTokens: z.number().int().positive(),
    maxOutputTokens: z.number().int().positive(),
    processingScope: z.enum(PROCESSING_SCOPES),
    routeClasses: z.array(z.string().regex(/^[a-z][a-z0-9-]{1,40}$/)).min(1),
    costMicroEurPer1kTokens: z.number().int().min(0),
    status: z.enum(MODEL_STATUSES),
    statusReason: z.string().min(1),
    eval: z
      .object({ report: z.string().nullable(), passed: z.boolean().nullable(), evaluatedOn: z.iso.date().nullable() })
      .strict(),
  })
  .strict();
export type ModelEntry = z.infer<typeof ModelEntrySchema>;

const RegistrySchema = z
  .object({
    schemaVersion: z.literal(1),
    models: z.array(ModelEntrySchema),
  })
  .strict();
export type ModelRegistry = z.infer<typeof RegistrySchema>;

/** Parse and validate registry data. Duplicate ids are rejected. Fails closed on any error. */
export function parseRegistry(data: unknown): ModelRegistry {
  const registry = RegistrySchema.parse(data);
  const seen = new Set<string>();
  for (const model of registry.models) {
    if (seen.has(model.id)) throw new Error(`duplicate model id in registry: ${model.id}`);
    if (model.hosted) {
      if (model.provider !== 'openai_compatible' || model.processingScope === 'local' || model.upstream !== null) {
        throw new Error(`model ${model.id}: a hosted model is openai_compatible, not local, and has no artifact`);
      }
    } else if (model.upstream === null && model.status !== 'blocked') {
      throw new Error(`model ${model.id}: only blocked models may lack a pinned artifact`);
    }
    seen.add(model.id);
  }
  return registry;
}
