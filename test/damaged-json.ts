// A parsed JSON value damaged at random, as storage, a tool or a person may damage a stored file:
// a value replaced by junk or by a copy of another, a key or item removed, an item repeated, text
// lengthened and numbers changed. Seeded, so a failing case replays.

import { isBoolean, isNumber, isString, type JsonValue } from '../src/utils/value-guards.js';

// A JSON value whose lists and records can be changed in place.
type Json = string | number | boolean | null | Json[] | { [field: string]: Json };
type Slot = { list: Json[]; index: number } | { record: { [field: string]: Json }; key: string };

const JUNK: readonly JsonValue[] = [
  null,
  0,
  -1,
  1e308,
  '',
  'x',
  '__proto__',
  [],
  {},
  true,
  '9999999pt',
  '-5mm',
  'a'.repeat(5000),
  [[[[]]]],
  { type: 'paragraph' },
  { type: 'doc' },
  { type: 'page' },
  { type: 'text', text: '' },
  { type: 'text' },
  { type: 'tableCell' },
  2 ** 53,
];

const isLeaf = (value: JsonValue): value is string | number | boolean | null =>
  value === null || isString(value) || isNumber(value) || isBoolean(value);

/** A changeable deep copy of a JSON value. */
function copyOf(value: JsonValue): Json {
  if (isLeaf(value)) return value;
  if (Array.isArray(value)) {
    const items: readonly JsonValue[] = value;
    return items.map(copyOf);
  }
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, copyOf(each)]));
}

// Every place a value sits: each item of a list and each key of a record.
function slotsOf(root: Json): Slot[] {
  const slots: Slot[] = [];
  const stack: Json[] = [root];
  for (let value = stack.pop(); value !== undefined; value = stack.pop()) {
    if (isLeaf(value)) continue;
    if (Array.isArray(value)) {
      const list = value;
      list.forEach((item, index) => {
        slots.push({ list, index });
        stack.push(item);
      });
    } else {
      const record = value;
      for (const [key, item] of Object.entries(record)) {
        slots.push({ record, key });
        stack.push(item);
      }
    }
  }
  return slots;
}

const valueAt = (slot: Slot): Json =>
  ('list' in slot ? slot.list[slot.index] : slot.record[slot.key]) ?? null;

function setAt(slot: Slot, value: Json): void {
  if ('list' in slot) slot.list[slot.index] = value;
  else slot.record[slot.key] = value;
}

function removeAt(slot: Slot): void {
  if ('list' in slot) slot.list.splice(slot.index, 1);
  else Reflect.deleteProperty(slot.record, slot.key);
}

// One damage at one place.
function damage(slot: Slot, slots: readonly Slot[], random: () => number): void {
  const pick = <T>(list: readonly T[]): T | undefined => list[Math.floor(random() * list.length)];
  const kind = random();
  const value = valueAt(slot);
  if (kind < 0.35) setAt(slot, copyOf(pick(JUNK) ?? null));
  else if (kind < 0.5) removeAt(slot);
  else if (kind < 0.7) {
    const other = pick(slots);
    setAt(slot, copyOf(other ? valueAt(other) : null));
  } else if (kind < 0.85 && 'list' in slot) slot.list.splice(slot.index, 0, copyOf(value));
  else if (isString(value)) setAt(slot, `${value}${pick(['', ' ', '"', '<', ';']) ?? ''}`);
  else if (isNumber(value)) setAt(slot, pick([-value, value + 0.5, value * 1e6]) ?? value);
}

/** A copy of a JSON value with one to `most` damages at random places. */
export function damagedJson(value: JsonValue, random: () => number, most = 6): JsonValue {
  const copy = copyOf(value);
  const slots = slotsOf(copy);
  const times = 1 + Math.floor(random() * most);
  for (let time = 0; time < times && slots.length; time += 1) {
    const slot = slots[Math.floor(random() * slots.length)];
    if (slot) damage(slot, slots, random);
  }
  return copy;
}
