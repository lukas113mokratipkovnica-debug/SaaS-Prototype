import type { ModulePermission } from './permissions.js';

/**
 * DRAFT module manifest shape for the F3 modules (ADR-0030). The Phase 02 Module SDK owns the
 * real manifest schema, registry, installation and lifecycle. This type only records what each F3
 * module declares so the SDK can adopt it; it registers nothing and grants nothing by itself.
 */
export interface ModuleManifestDraft {
  /** Catalog id, e.g. `mod.orders` (docs/product/module-catalog.md). */
  id: string;
  version: string;
  name: string;
  kind: 'horizontal' | 'vertical' | 'adapter';
  /** Other modules whose public interface this module calls. */
  dependsOn: readonly string[];
  permissions: readonly ModulePermission[];
  /** Tables this module is the single source of truth for. */
  ownsTables: readonly string[];
  /** Outbox event types it emits (`<aggregate>.<verb>.v<n>`). */
  emits: readonly string[];
  /** Platform services it relies on that are not finished yet (gate evidence). */
  blockedOn: readonly string[];
}
