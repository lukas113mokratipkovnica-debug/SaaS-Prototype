import { z } from 'zod';
import { CATALOG_STATUSES, MODULE_ID, TAXONOMY_KEY } from './manifest.js';
import { isGrantableRole } from './roles.js';
import { isRange, isVersion } from './semver.js';

/**
 * Industry template, version 1 (Phase 02 directive §3, ADR-0020). A template is a starting
 * composition: modules with version ranges and configuration, role profiles, assistant profile
 * declarations, navigation order and business settings. It never grants permissions by itself;
 * installing its modules goes through the same lifecycle and entitlement checks as any module.
 * Workspaces may combine modules from several templates.
 */

export const TEMPLATE_VERSION = 1;
export const TEMPLATE_ID = /^tpl\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const KEY = /^[a-z][a-z0-9_]{0,62}$/;
/** ISO 4217 code shape; the registry pipeline checks it against `Intl.supportedValuesOf('currency')`. */
const CURRENCY = /^[A-Z]{3}$/;

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const TemplateShape = z.strictObject({
  templateVersion: z.literal(TEMPLATE_VERSION),
  id: z.string().max(64).regex(TEMPLATE_ID),
  version: z.string().refine(isVersion, 'not a semantic version'),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(500),
  industries: z.array(z.string().max(120).regex(TAXONOMY_KEY)).min(1),
  status: z.enum(CATALOG_STATUSES),
  modules: z
    .array(
      z.strictObject({
        module: z.string().regex(MODULE_ID),
        range: z.string().refine(isRange, 'not a supported version range'),
        /** Overrides for the module's configuration fields; validated against the resolved manifest. */
        config: z.record(z.string(), z.unknown()),
      }),
    )
    .min(1),
  /** Named starting profiles for the F1 roles; labels are display text, the role carries authority. */
  roleProfiles: z
    .array(z.strictObject({ key: z.string().regex(KEY), role: z.string(), label: z.string().trim().min(1).max(60) }))
    .min(1),
  /** Declarations only: F4 creates the assistant profiles through its own port and policy. */
  assistantProfiles: z.array(
    z.strictObject({
      key: z.string().regex(KEY),
      purpose: z.string().trim().min(1).max(300),
      tier: z.int().min(1).max(5),
      modules: z.array(z.string().regex(MODULE_ID)).min(1),
    }),
  ),
  navigation: z.array(z.strictObject({ module: z.string().regex(MODULE_ID), key: z.string().regex(KEY) })),
  /** Formats and time zone only; the language is always English (ADR-0019). */
  settings: z.strictObject({
    timeZone: z.string().refine(isTimeZone, 'not an IANA time zone'),
    currency: z.string().regex(CURRENCY),
    weekStartsOn: z.enum(['monday', 'sunday']),
  }),
});

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  return [...new Set(values.filter((v) => (seen.has(v) ? true : (seen.add(v), false))))];
}

export const IndustryTemplateSchema = TemplateShape.superRefine((t, ctx) => {
  const issue = (path: (string | number)[], message: string) => {
    ctx.addIssue({ code: 'custom', message, path, input: t });
  };
  const modules = new Set(t.modules.map((m) => m.module));
  for (const d of duplicates(t.modules.map((m) => m.module))) issue(['modules'], `duplicate module ${d}`);
  for (const d of duplicates(t.roleProfiles.map((r) => r.key))) issue(['roleProfiles'], `duplicate profile ${d}`);
  t.roleProfiles.forEach((r, i) => {
    if (!isGrantableRole(r.role)) issue(['roleProfiles', i, 'role'], `unknown role ${r.role}`);
  });
  if (!t.roleProfiles.some((r) => r.role === 'owner')) issue(['roleProfiles'], 'a template needs an owner profile');
  for (const d of duplicates(t.assistantProfiles.map((a) => a.key))) issue(['assistantProfiles'], `duplicate ${d}`);
  t.assistantProfiles.forEach((a, i) => {
    for (const m of a.modules) {
      if (!modules.has(m)) issue(['assistantProfiles', i, 'modules'], `${m} is not part of the template`);
    }
  });
  t.navigation.forEach((n, i) => {
    if (!modules.has(n.module)) issue(['navigation', i, 'module'], `${n.module} is not part of the template`);
  });
  for (const d of duplicates(t.navigation.map((n) => `${n.module}/${n.key}`))) issue(['navigation'], `duplicate ${d}`);
});

export type IndustryTemplate = z.output<typeof IndustryTemplateSchema>;
export type IndustryTemplateInput = z.input<typeof IndustryTemplateSchema>;
export type TemplateResult = { ok: true; template: IndustryTemplate } | { ok: false; issues: string[] };

export function validateTemplate(input: unknown): TemplateResult {
  const result = IndustryTemplateSchema.safeParse(input);
  if (result.success) return { ok: true, template: result.data };
  return { ok: false, issues: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
}

export function defineTemplate(input: IndustryTemplateInput): Readonly<IndustryTemplate> {
  const result = validateTemplate(input);
  if (!result.ok) throw new Error(`invalid industry template:\n${result.issues.join('\n')}`);
  return Object.freeze(result.template);
}
