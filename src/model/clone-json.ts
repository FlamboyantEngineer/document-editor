import { isFields } from '../utils/value-guards.js';

/**
 * A deep copy of a JSON value, as `JSON.parse(JSON.stringify(value))` gives it: plain objects and
 * arrays of this realm (a room's shared types take no other), a property whose value is
 * `undefined` left out, and an `undefined` array item as `null`.
 */
export function cloneJson<V>(value: V): V {
  if (Array.isArray(value)) {
    const copy = Object.assign([], value);
    copy.forEach((item, index) => {
      Reflect.set(copy, index, item === undefined ? null : cloneJson(item));
    });
    return copy;
  }
  if (!isFields(value)) return value;
  const copy = { ...value };
  for (const [key, item] of Object.entries(copy)) {
    if (item === undefined) Reflect.deleteProperty(copy, key);
    else Reflect.set(copy, key, cloneJson(item));
  }
  return copy;
}
