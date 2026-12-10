/**
 * Voice (#04): industry-neutral voice channel. The engine is `@saas/intel-voice`; this package
 * declares the module to the registry. Draft: it is not registered in the first-party catalog yet
 * (see docs/plans/voice/PLAN.md), because its permissions must first exist in the module kernel
 * role table, which is security-sensitive and needs an independent review.
 */
export const MODULE_ID = 'mod.voice';
export { MANIFEST } from './manifest.js';
