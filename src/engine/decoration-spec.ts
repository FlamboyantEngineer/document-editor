// Values a plugin hands a node view in its decorations' specs. A spec is ProseMirror's untyped
// object, so each value is read back through the predicate of the type the plugin set.

import type { Decoration } from 'prosemirror-view';
import { isFields } from '../utils/value-guards.js';

/** The value a decoration's spec holds under `name`, when it is of the kind `is` accepts. */
export function specValue<T>(
  decoration: Decoration,
  name: string,
  is: (value: unknown) => value is T,
): T | undefined {
  const spec: unknown = decoration.spec;
  const value = isFields(spec) ? spec[name] : undefined;
  return is(value) ? value : undefined;
}

/** The first value of the kind `is` accepts that one of the decorations' specs holds under `name`. */
export function specValueIn<T>(
  decorations: readonly Decoration[],
  name: string,
  is: (value: unknown) => value is T,
): T | null {
  for (const decoration of decorations) {
    const value = specValue(decoration, name, is);
    if (value !== undefined) return value;
  }
  return null;
}
