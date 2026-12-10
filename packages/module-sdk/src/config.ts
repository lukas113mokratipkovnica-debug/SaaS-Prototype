import { z } from 'zod';

/**
 * Module configuration schema (manifest `configuration.fields`). A small declarative language
 * instead of arbitrary JSON Schema: every field has a type, bounds and a default, so the server
 * can validate tenant overrides without running module code, and the UI can render a form.
 *
 * Secrets never live in configuration. A field that refers to a credential holds only the name
 * of the secret in approved secret storage (`secret_ref`); its value is never stored or returned.
 */
export const CONFIG_KEY = /^[a-z][a-z0-9_]{0,62}$/;
const SECRET_LIKE = /(secret|password|passwd|token|api_?key|private_?key|credential)/;
const SECRET_REF_VALUE = /^[a-z][a-z0-9_.-]{1,63}$/;

const base = {
  key: z.string().regex(CONFIG_KEY),
  description: z.string().min(1).max(300),
  /** Whether a tenant may override the default. Platform-fixed values are `false`. */
  overridable: z.boolean().default(true),
};

const BooleanField = z.strictObject({ ...base, type: z.literal('boolean'), default: z.boolean() });
const IntegerField = z.strictObject({
  ...base,
  type: z.literal('integer'),
  default: z.int(),
  min: z.int(),
  max: z.int(),
});
const DurationField = z.strictObject({
  ...base,
  type: z.literal('duration_minutes'),
  default: z.int().min(0),
  min: z.int().min(0),
  max: z.int().max(525_600),
});
const StringField = z.strictObject({
  ...base,
  type: z.literal('string'),
  default: z.string(),
  maxLength: z.int().min(1).max(2000),
});
const EnumField = z.strictObject({
  ...base,
  type: z.literal('enum'),
  default: z.string(),
  values: z
    .array(z.string().regex(CONFIG_KEY))
    .min(1)
    .refine((v) => new Set(v).size === v.length, 'enum values must be unique'),
});
const SecretRefField = z.strictObject({
  ...base,
  type: z.literal('secret_ref'),
  default: z.null(),
});

export const ConfigFieldSchema = z
  .discriminatedUnion('type', [BooleanField, IntegerField, DurationField, StringField, EnumField, SecretRefField])
  .superRefine((field, ctx) => {
    const issue = (message: string) => {
      ctx.addIssue({ code: 'custom', message, input: field });
    };
    if (field.type === 'secret_ref') {
      if (!field.key.endsWith('_ref')) issue(`secret reference ${field.key} must end with _ref`);
      return;
    }
    if (SECRET_LIKE.test(field.key)) issue(`${field.key} looks like a secret; use a secret_ref field`);
    if ((field.type === 'integer' || field.type === 'duration_minutes') && field.min > field.max) {
      issue(`${field.key}: min is greater than max`);
    }
    if (!valueSchema(field).safeParse(field.default).success) issue(`${field.key}: default does not fit the field`);
  });
export type ConfigField = z.output<typeof ConfigFieldSchema>;

export const ConfigFieldsSchema = z
  .array(ConfigFieldSchema)
  .refine((fields) => new Set(fields.map((f) => f.key)).size === fields.length, 'configuration keys must be unique');

/** The validator for one field's value. */
export function valueSchema(field: ConfigField): z.ZodType {
  switch (field.type) {
    case 'boolean':
      return z.boolean();
    case 'integer':
    case 'duration_minutes':
      return z.int().min(field.min).max(field.max);
    case 'string':
      return z.string().max(field.maxLength);
    case 'enum':
      return z.enum(field.values as [string, ...string[]]);
    case 'secret_ref':
      return z.string().regex(SECRET_REF_VALUE).nullable();
  }
}

export type ConfigValues = Record<string, unknown>;

/**
 * Validate tenant overrides: only declared, overridable keys, each value within its field.
 * Unknown keys are refused, never ignored, so a typo cannot silently fall back to a default.
 */
export function parseOverrides(
  fields: readonly ConfigField[],
  overrides: unknown,
): { ok: true; value: ConfigValues } | { ok: false; issues: string[] } {
  const shape: Record<string, z.ZodType> = {};
  for (const f of fields) if (f.overridable) shape[f.key] = valueSchema(f).optional();
  const result = z.strictObject(shape).safeParse(overrides ?? {});
  if (result.success) {
    const value: ConfigValues = {};
    for (const [k, v] of Object.entries(result.data)) if (v !== undefined) value[k] = v;
    return { ok: true, value };
  }
  return {
    ok: false,
    issues: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}

/** Defaults with the overrides applied (overrides must already be parsed). */
export function effectiveConfig(fields: readonly ConfigField[], overrides: ConfigValues): ConfigValues {
  const config: ConfigValues = {};
  for (const f of fields) config[f.key] = Object.hasOwn(overrides, f.key) ? overrides[f.key] : f.default;
  return config;
}

export interface OverrideUpgrade {
  /** Overrides carried into the new version unchanged. */
  kept: ConfigValues;
  /** Keys whose field the new version removed. */
  removed: string[];
  /** Keys whose stored value the new version no longer accepts. The upgrade must stop. */
  conflicts: { key: string; reason: string }[];
}

/**
 * Carry tenant overrides across a version change. A tenant customization is never dropped or
 * rewritten silently: a value the new version rejects is a conflict, and the caller refuses the
 * upgrade until a reviewed migration handles it.
 */
export function upgradeOverrides(next: readonly ConfigField[], overrides: ConfigValues): OverrideUpgrade {
  const byKey = new Map(next.map((f) => [f.key, f]));
  const result: OverrideUpgrade = { kept: {}, removed: [], conflicts: [] };
  for (const [key, value] of Object.entries(overrides)) {
    const field = byKey.get(key);
    if (!field) {
      result.removed.push(key);
    } else if (!field.overridable) {
      result.conflicts.push({ key, reason: 'no longer overridable' });
    } else if (!valueSchema(field).safeParse(value).success) {
      result.conflicts.push({ key, reason: 'value not accepted by the new version' });
    } else {
      result.kept[key] = value;
    }
  }
  return result;
}
