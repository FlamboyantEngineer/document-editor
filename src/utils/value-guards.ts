// Type predicates for the primitive shapes a value read from outside the editor may take: JSON,
// a DOM event's detail, a stored record, a host's answer. Readers and validators narrow through
// them, so each check states the type it proves.

/** Whether a value is a string. */
export const isString = (value: unknown): value is string => typeof value === 'string';

/** Whether a value is a number, `NaN` and the infinities included. */
export const isNumber = (value: unknown): value is number => typeof value === 'number';

/** Whether a value is `true` or `false`. */
export const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

/** Whether a value can be called. */
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- the predicate proves only that the value is callable, as typeof does.
export const isFunction = (value: unknown): value is Function => typeof value === 'function';

/** Whether a value is an object, an array included, and not null. */
export const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null;

/**
 * The fields of an object read from outside the editor, each still to be decoded by the reader
 * that knows what it holds.
 */
// oxlint-disable-next-line quality/no-unsafe-dictionary-type -- the decoding boundary: a field's type is unknown until the reader that owns it decodes it.
export type Fields = { readonly [field: string]: unknown };

/** Whether a value is an object with fields: not null, not an array. */
export const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A value as JSON, a stored document or a room's record holds it, before a reader decodes it. */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [field: string]: JsonValue };

/** Whether a value is absent: `null` or `undefined`. */
export const isMissing = <T>(value: T | null | undefined): value is null | undefined =>
  value === null || value === undefined;

/**
 * Gives back a value the caller's invariant says is there, such as an entry at an index it just
 * counted, and throws, naming the value, when the invariant does not hold.
 */
export function requireDefined<T>(value: T, name: string): NonNullable<T> {
  if (value === null || value === undefined) throw new Error(`Expected ${name} to be defined.`);
  return value;
}

/** Whether a value is a symbol, which JSON leaves out as it leaves out `undefined`. */
export const isSymbol = (value: unknown): value is symbol => typeof value === 'symbol';

/**
 * Whether a value is JSON, all the way down, as `JSON.parse` or a ProseMirror node's `toJSON` gives
 * one: a field left undefined counts as one JSON leaves out.
 */
export function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || isString(value) || isBoolean(value) || isNumber(value)) return true;
  if (Array.isArray(value)) return value.every(isJsonValue);
  return (
    isFields(value) && Object.values(value).every((each) => each === undefined || isJsonValue(each))
  );
}

/** Whether a JSON value is an object, not a list. */
export const isJsonObject = (value: unknown): value is { readonly [field: string]: JsonValue } =>
  isFields(value) && isJsonValue(value);
