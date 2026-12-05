import { assert } from 'vitest';

/** Fails the test when `value` is null or undefined, and gives it back without them. */
export function expectPresent<T>(value: T): NonNullable<T> {
  assert.exists(value);
  return value;
}

/** Fails the test unless `value` is an instance of `type`, and gives it back as one. */
export function expectInstance<V, T>(value: V, type: abstract new (...args: never[]) => T): V & T {
  if (!(value instanceof type)) assert.fail(`expected an instance of ${type.name}`);
  return value;
}
