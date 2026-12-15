import type { JSONSchema, ObjectSchema } from './schema';

export type ValidationResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; errors: string[] };

/**
 * Validate (and gently coerce) tool arguments from a model against a tool's schema.
 * Small models often send numbers as strings ("12") or booleans as "true"; we accept
 * those. Unknown properties are dropped. Errors are phrased for the model to fix.
 */
/** Check any value against a (subset) JSON Schema, e.g. extract_data's user-given schema. */
export function validateValue(schema: JSONSchema, input: unknown): { ok: true; value: unknown } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const value = check(schema, input, '', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

export function validateArgs(schema: ObjectSchema, input: unknown): ValidationResult {
  const errors: string[] = [];
  const value = check(schema, input, '', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: value as Record<string, unknown> };
}

function check(schema: JSONSchema, v: unknown, path: string, errors: string[]): unknown {
  const at = path || 'arguments';
  if ('anyOf' in schema) {
    for (const option of schema.anyOf) {
      const errs: string[] = [];
      const out = check(option, v, path, errs);
      if (!errs.length) return out;
    }
    errors.push(`${at}: does not match any allowed form`);
    return v;
  }
  switch (schema.type) {
    case 'string': {
      const s = typeof v === 'number' || typeof v === 'boolean' ? String(v) : schema.format === 'json' && typeof v === 'object' && v !== null ? JSON.stringify(v) : v;
      if (typeof s !== 'string') {
        errors.push(`${at}: expected a string`);
        return v;
      }
      if (schema.enum && !schema.enum.includes(s)) errors.push(`${at}: must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`);
      return s;
    }
    case 'number':
    case 'integer': {
      const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isFinite(n)) {
        errors.push(`${at}: expected a number`);
        return v;
      }
      if (schema.type === 'integer' && !Number.isInteger(n)) errors.push(`${at}: expected an integer`);
      if (schema.minimum !== undefined && n < schema.minimum) errors.push(`${at}: must be ≥ ${schema.minimum}`);
      if (schema.maximum !== undefined && n > schema.maximum) errors.push(`${at}: must be ≤ ${schema.maximum}`);
      return n;
    }
    case 'boolean': {
      if (v === 'true') return true;
      if (v === 'false') return false;
      if (typeof v !== 'boolean') errors.push(`${at}: expected true or false`);
      return v;
    }
    case 'array': {
      const list = typeof v === 'string' ? safeParse(v) : v;
      if (!Array.isArray(list)) {
        errors.push(`${at}: expected an array`);
        return v;
      }
      return list.map((item, i) => check(schema.items, item, `${at}[${i}]`, errors));
    }
    case 'object': {
      // Models sometimes send "{}" or null when there are no arguments.
      const obj = v === null || v === undefined || v === '' ? {} : typeof v === 'string' ? safeParse(v) : v;
      if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
        errors.push(`${at}: expected an object`);
        return v;
      }
      const src = obj as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const key of schema.required ?? []) {
        if (src[key] === undefined || src[key] === null) errors.push(`${path ? `${path}.` : ''}${key}: required`);
      }
      for (const [key, sub] of Object.entries(schema.properties)) {
        if (src[key] === undefined || src[key] === null) continue;
        out[key] = check(sub, src[key], path ? `${path}.${key}` : key, errors);
      }
      return out;
    }
  }
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
