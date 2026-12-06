import {
  type Fields,
  isBoolean,
  isFields,
  isFunction,
  isNumber,
  isString,
  type JsonValue,
} from '../utils/value-guards.js';

// What JSON leaves out of an object: `undefined`, a function or a symbol.
const LEFT_OUT = Symbol('left out');

// A copied value: what JSON reads back.
type JsonCopy = string | number | boolean | null | readonly JsonCopy[] | Fields;

/**
 * A deep copy of a JSON value, exactly as `JSON.parse(JSON.stringify(value))` gives it, made of
 * plain objects and arrays of this realm (a room's shared types take no other): a value with
 * `toJSON` copied as what it gives, a non-finite number as `null`, `undefined`, functions and
 * symbols left out of objects and `null` in arrays, as is an array's hole. Keys are defined as
 * own properties, so a stored `"__proto__"` key stays a key and never sets a prototype.
 */
export function cloneJson<V>(value: V): V {
  const holder = { value };
  place(holder, 'value', copied(value, ''));
  return holder.value;
}

// Puts a copied value in its slot, defining it so that no setter (`__proto__`) runs.
function place<C extends object, T>(container: C, key: string | number, value: T): void {
  if (value === LEFT_OUT) Reflect.deleteProperty(container, key);
  else
    Reflect.defineProperty(container, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
}

// A value JSON writes as what its `toJSON` gives, such as a date.
function hasToJson<V>(value: V): value is V & { toJSON(key: string): JsonValue } {
  return isFields(value) && isFunction(value['toJSON']);
}

function copied<V>(value: V, key: string): JsonCopy | typeof LEFT_OUT {
  const shown: unknown = hasToJson(value) ? value.toJSON(key) : value;
  if (shown === null || isString(shown) || isBoolean(shown)) return shown;
  if (isNumber(shown)) return Number.isFinite(shown) ? shown : null;
  if (Array.isArray(shown)) {
    const items: readonly unknown[] = shown;
    return copiedArray(items);
  }
  if (isFields(shown)) return copiedObject(shown);
  if (Object(shown) instanceof BigInt) throw new TypeError('A BigInt has no JSON form');
  return LEFT_OUT;
}

function copiedArray<V>(items: readonly V[]): JsonCopy[] {
  const copy: JsonCopy[] = Array.from({ length: items.length }, () => null);
  for (let index = 0; index < items.length; index += 1) {
    const item = copied(items[index], String(index));
    place(copy, index, item === LEFT_OUT ? null : item);
  }
  return copy;
}

function copiedObject(fields: Fields): Fields {
  const copy: Fields = {};
  for (const key of Object.keys(fields)) place(copy, key, copied(fields[key], key));
  return copy;
}
