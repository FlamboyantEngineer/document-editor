// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cloneJson } from './clone-json.js';

const roundTrip = <V>(value: V): string => JSON.stringify(value);

describe('JSON copies', () => {
  it('DOCE-FORMAT-1.1 keeps a stored "__proto__" key as a key, never as a prototype', () => {
    const stored = { kept: 1, ...JSON.parse('{"__proto__": {"polluted": true}}') };
    const copy = cloneJson(stored);

    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
    expect(Object.keys(copy)).toEqual(['kept', '__proto__']);
    expect(Object.getOwnPropertyDescriptor(copy, '__proto__')?.value).toEqual({ polluted: true });
    expect(JSON.stringify(copy)).toBe(roundTrip(stored));
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it('DOCE-FORMAT-1.1 writes holes, non-finite numbers, functions and symbols as JSON does', () => {
    const list: unknown[] = [1];
    list[2] = 3;
    list.push(Number.NaN, Number.POSITIVE_INFINITY, undefined, () => 1, Symbol('s'));
    const value = {
      list,
      count: Number.NEGATIVE_INFINITY,
      gone: undefined,
      call: () => 1,
      mark: Symbol('s'),
      nested: {
        when: new Date(Date.UTC(2026, 0, 2)),
        own: { toJSON: (key: string) => `at ${key}` },
      },
    };
    const copy = cloneJson(value);

    expect(1 in list).toBe(false);
    expect(copy).toStrictEqual(JSON.parse(roundTrip(value)));
    expect(copy.list).toStrictEqual([1, null, 3, null, null, null, null, null]);
    expect(Object.keys(copy)).toEqual(['list', 'count', 'nested']);
    expect(copy.nested).toStrictEqual({ when: '2026-01-02T00:00:00.000Z', own: 'at own' });
  });

  it('DOCE-FORMAT-1.1 detaches plain objects and arrays of this realm', () => {
    const value = { rows: [{ cells: [1, 2] }] };
    const copy = cloneJson(value);
    copy.rows[0]?.cells.push(3);

    expect(value.rows[0]?.cells).toEqual([1, 2]);
    expect(copy.constructor).toBe(Object);
    expect(copy.rows.constructor).toBe(Array);
    expect(cloneJson(null)).toBeNull();
  });
});
