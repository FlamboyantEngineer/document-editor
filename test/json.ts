// JSON read in tests and browser tests: parsed into `JsonValue` where it enters, then walked with
// typed records instead of assertions.

import { isBoolean, isNumber, isString, type JsonValue } from '../src/utils/value-guards.js';

/** A JSON object. */
export type JsonRecord = { readonly [field: string]: JsonValue };

/** Whether a value is JSON: a string, finite number, boolean, null, or an array or object of JSON. */
export function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || isString(value) || isBoolean(value)) return true;
  if (isNumber(value)) return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (typeof value !== 'object') return false;
  return Object.values(value).every(isJsonValue);
}

/** Whether a JSON value is an object. */
export const isJsonRecord = (value: JsonValue | undefined): value is JsonRecord =>
  value !== undefined && value !== null && typeof value === 'object' && !Array.isArray(value);

/** The JSON value of a text; throws when it is not JSON. */
export function parseJson(text: string): JsonValue {
  const value: unknown = JSON.parse(text);
  if (!isJsonValue(value)) throw new TypeError('The text is not JSON.');
  return value;
}

/** The value at a path of object keys, or undefined where the path leaves the objects. */
export function jsonAt(
  value: JsonValue | undefined,
  ...path: readonly string[]
): JsonValue | undefined {
  let at = value;
  for (const key of path) at = isJsonRecord(at) ? at[key] : undefined;
  return at;
}

/** The object at a path of object keys, or an empty one. */
export const jsonRecordAt = (
  value: JsonValue | undefined,
  ...path: readonly string[]
): JsonRecord => {
  const at = jsonAt(value, ...path);
  return isJsonRecord(at) ? at : {};
};

/** Whether a JSON value is an array. */
export const isJsonArray = (value: JsonValue | undefined): value is readonly JsonValue[] =>
  Array.isArray(value);

/** The array at a path of object keys, or an empty one. */
export const jsonListAt = (
  value: JsonValue | undefined,
  ...path: readonly string[]
): readonly JsonValue[] => {
  const at = jsonAt(value, ...path);
  return isJsonArray(at) ? at : [];
};
