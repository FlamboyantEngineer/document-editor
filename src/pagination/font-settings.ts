// The settings of one name a template holds, at any depth: its `font` settings, the text styles',
// the regions', the lists'. The pages read the families they name, and draw a template whose
// stacks name served families.

import { type Fields, isFields, isString } from '../utils/value-guards.js';
import type { Writable } from '../utils/writable.js';

/** A text setting, with the object that holds it. */
interface TextSetting {
  readonly holder: Writable<Fields>;
  readonly text: string;
}

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/** Each text setting called `name` under a value, in the order its fields and items hold them. */
function* textSettings(
  value: Fields | readonly unknown[],
  name: string,
): Generator<TextSetting> {
  for (const [key, child] of Object.entries(value)) {
    if (key === name && isString(child) && isFields(value)) yield { holder: value, text: child };
    else if (isFields(child) || isList(child)) yield* textSettings(child, name);
  }
}

/** Each `font` setting under a value, its stack as `font`. */
export function* fontSettings(
  value: Fields | readonly unknown[],
): Generator<{ readonly font: string }> {
  for (const { text } of textSettings(value, 'font')) yield { font: text };
}

/** A copy of a template, or part of one, with each text setting called `name` replaced. */
export function replaceSettings<T extends object>(
  value: T,
  name: string,
  replace: (text: string) => string,
): T {
  const copy = structuredClone(value);
  if (isFields(copy) || isList(copy))
    for (const setting of textSettings(copy, name)) setting.holder[name] = replace(setting.text);
  return copy;
}

/** A copy of a template, or part of one, with each `font` setting's stack replaced. */
export const replaceFonts = <T extends object>(value: T, replace: (stack: string) => string): T =>
  replaceSettings(value, 'font', replace);
