import { type Fields, isFields, type JsonValue } from './value-guards.js';

// An object's fields with their keys sorted; any other value as it is.
const sortedFields = (_key: string, each: Fields | JsonValue): Fields | JsonValue =>
  isFields(each)
    ? Object.fromEntries(Object.entries(each).sort(([a], [b]) => (a < b ? -1 : 1)))
    : each;

/** JSON text with object keys sorted and arrays in their original order. */
export function stableKey<V>(value: V): string {
  return JSON.stringify(value, sortedFields);
}

/** FNV-1a, 32 bits, over a text's UTF-16 units, from `seed`. */
export function fnv(text: string, seed = 0x81_1c_9d_c5): number {
  let hash = seed;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01_00_01_93) >>> 0;
  }
  return hash;
}
