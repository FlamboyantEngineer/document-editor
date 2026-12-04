import { isBoolean, isFunction, isNumber, isString } from '../utils/value-guards.js';
// How many bytes a value takes written as JSON in UTF-8, measured without writing it and given up
// once past a limit, so measuring a value far over a limit, or one that shares a large part in many
// places, costs no more than the limit.

// The UTF-8 bytes of a string's JSON: one per character of its escaped form, one or two more for
// each character past ASCII. A surrogate pair is four bytes, two for each half.
function stringBytes(text: string): number {
  const json = JSON.stringify(text);
  let bytes = json.length;
  for (let index = 0; index < json.length; index += 1) {
    const code = json.charCodeAt(index);
    if (code < 0x80) continue;
    bytes += code < 0x8_00 || (code >= 0xd8_00 && code <= 0xdf_ff) ? 1 : 2;
  }
  return bytes;
}

// The bytes of a value that is not an object or array, as `JSON.stringify` writes it.
function scalarBytes(value: unknown): number {
  if (isString(value)) return stringBytes(value);
  if (isNumber(value)) return Number.isFinite(value) ? String(value).length : 4;
  if (isBoolean(value)) return value ? 4 : 5;
  return 4;
}

const isOmitted = (value: unknown) =>
  value === undefined || isFunction(value) || typeof value === 'symbol';

/**
 * The bytes `value` takes as UTF-8 JSON, the same count `JSON.stringify` gives; once the count
 * passes `limit`, a count past it, without measuring the rest.
 */
export function jsonBytesWithin(value: unknown, limit: number): number {
  let total = 0;
  const visit = (each: unknown): void => {
    if (total > limit) return;
    if (each === null || typeof each !== 'object') {
      total += scalarBytes(each);
      return;
    }
    if (Array.isArray(each)) {
      total += 2 + Math.max(0, each.length - 1);
      for (const item of each) visit(isOmitted(item) ? null : item);
      return;
    }
    const entries = Object.entries(each).filter(([, item]) => !isOmitted(item));
    total += 2 + Math.max(0, entries.length - 1);
    for (const [key, item] of entries) {
      total += stringBytes(key) + 1;
      visit(item);
    }
  };
  visit(value);
  return total;
}
