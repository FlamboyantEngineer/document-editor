// The `font` settings a template holds, at any depth: the text styles', the regions', the lists'.
// The pages read the families they name, and draw a template whose stacks name served families.

import { type Fields, isFields, isString } from '../utils/value-guards.js';
import type { Writable } from '../utils/writable.js';

/** A `font` setting, with the object that holds it. */
interface FontSetting {
  readonly holder: Writable<Fields>;
  readonly font: string;
}

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/** Each `font` setting under a value, in the order its fields and items hold them. */
export function* fontSettings(value: Fields | readonly unknown[]): Generator<FontSetting> {
  for (const [key, child] of Object.entries(value)) {
    if (key === 'font' && isString(child) && isFields(value)) yield { holder: value, font: child };
    else if (isFields(child) || isList(child)) yield* fontSettings(child);
  }
}

/** A copy of a template, or part of one, with each `font` setting's stack replaced. */
export function replaceFonts<T extends object>(value: T, replace: (stack: string) => string): T {
  const copy = structuredClone(value);
  if (isFields(copy) || isList(copy))
    for (const setting of fontSettings(copy)) setting.holder.font = replace(setting.font);
  return copy;
}
