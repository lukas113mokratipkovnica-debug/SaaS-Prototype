import type { Language, ModelEntry, ModelRegistry, ProcessingScope } from './registry.js';
import { scopeAllows } from './registry.js';

/**
 * Model router (spec §12): deterministic first; otherwise the smallest approved model that meets
 * every constraint; fallbacks only within the same constraints. Escalation to a larger model is a
 * rule of the route class, never the model's own choice, and never beyond the profile's tier.
 */
export interface RouteRequest {
  /** The profile's route class (`deterministic` means no model at all). */
  routeClass: string;
  /** The profile's tier. A model must be registered for it. */
  tier: number;
  language: Language;
  needsToolCalling: boolean;
  /** Strictest scope the workspace's data may be processed in. */
  allowedScope: ProcessingScope;
  /** Estimated prompt + output tokens; the model's context must hold them. */
  estimatedTokens: number;
  /** Development/test only: allow `candidate` models (never in production configuration). */
  allowCandidates: boolean;
}

export type RouteDecision =
  | { kind: 'deterministic' }
  | { kind: 'model'; primary: ModelEntry; fallbacks: readonly ModelEntry[] }
  | { kind: 'none'; reason: string };

export const DETERMINISTIC_ROUTE = 'deterministic';

export function route(registry: ModelRegistry, request: RouteRequest): RouteDecision {
  if (request.routeClass === DETERMINISTIC_ROUTE) return { kind: 'deterministic' };
  const eligible = registry.models
    .filter((m) => m.routeClasses.includes(request.routeClass))
    .filter((m) => m.status === 'approved' || (request.allowCandidates && m.status === 'candidate'))
    .filter((m) => m.tiers.includes(request.tier))
    .filter((m) => m.languages.includes(request.language))
    .filter((m) => !request.needsToolCalling || m.toolCalling)
    .filter((m) => scopeAllows(request.allowedScope, m.processingScope))
    .filter((m) => m.contextTokens >= request.estimatedTokens)
    // Smallest first; approved before candidate at equal size; stable by id.
    .sort(
      (a, b) =>
        a.parametersB - b.parametersB ||
        Number(b.status === 'approved') - Number(a.status === 'approved') ||
        a.id.localeCompare(b.id),
    );
  const [primary, ...fallbacks] = eligible;
  if (!primary) return { kind: 'none', reason: 'no_eligible_model' };
  return { kind: 'model', primary, fallbacks: fallbacks.slice(0, 2) };
}
