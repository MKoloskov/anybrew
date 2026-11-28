import type { SchemaField } from './schemas/types';

// The "several of a fixed list" field type (task S1): the chosen option values, as a list.

/** Whether a value fits a multiselect field: a list of its option values, none twice. */
export function fitsMultiselect(field: SchemaField, value: unknown): boolean {
  const known = new Set((field.options ?? []).map((o) => o.value));
  return Array.isArray(value) && value.every((x) => typeof x === 'string' && known.has(x)) && new Set(value).size === value.length;
}

/** The chosen values in the order of the options, so a value reads the same however it was ticked; nothing chosen is null. */
export function cleanMultiselect(field: SchemaField, value: string[]): string[] | null {
  const chosen = (field.options ?? []).map((o) => o.value).filter((v) => value.includes(v));
  return chosen.length ? chosen : null;
}
