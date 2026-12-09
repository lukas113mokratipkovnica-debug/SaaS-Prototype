import type { CatalogInput } from '@saas/modules';
import { TAXONOMY_ROOTS } from '@saas/modules';

/**
 * Composition root of the first-party catalog (ADR-0020 §3). `pnpm run registry:sync` registers
 * exactly what is listed here. Adding a module means adding its package and one import in
 * `modules`; no core registry code changes. The catalog has no size limit (ADR-0011).
 *
 * Current content: the taxonomy roots only. The F3 modules move to SDK manifests in F2 slice 3,
 * and the taxonomy research seed and templates follow in slice 7 (docs/plans/f2/PLAN.md).
 */
export const CATALOG: CatalogInput = {
  taxonomy: [...TAXONOMY_ROOTS],
  modules: [],
  templates: [],
};
