import type { TemplateFile } from '../../model/index.js';
import type { JsonValue } from '../../utils/value-guards.js';
import type { Writable } from '../../utils/writable.js';
import {
  editedTemplate,
  isJsonFields,
  isJsonList,
  type JsonFields,
  jsonOf,
} from './template-settings.js';
// Renaming and deleting a custom style with what refers to it: the style in every scope's custom
// styles, a section's override of it too, and each block of the template's content in the style
// (its stored `attrs.style`).

// Custom styles with one renamed in place, keeping their order, or taken out for null.
function renamedStyles(custom: JsonFields, from: string, to: string | null): JsonFields {
  return Object.fromEntries(
    Object.entries(custom).flatMap(([key, style]) =>
      key !== from ? [[key, style]] : to === null ? [] : [[to, style]],
    ),
  );
}

// A value with the style renamed wherever it is named, below it; extensions are the host's.
function renamed(value: JsonValue, from: string, to: string | null): JsonValue {
  if (isJsonList(value)) return value.map((each) => renamed(each, from, to));
  if (!isJsonFields(value)) return value;
  const next: Writable<JsonFields> = Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      key === 'extensions' ? child : renamed(child, from, to),
    ]),
  );
  if (isJsonFields(next.custom) && next.custom[from] !== undefined)
    next.custom = renamedStyles(next.custom, from, to);
  return isJsonFields(next.attrs) && next.attrs.style === from
    ? restyled(next, next.attrs, to)
    : next;
}

// A block of stored content in the style, in the renamed one, or, for null, in none: a heading
// that took the style becomes a paragraph of the same text.
function restyled(block: JsonFields, own: JsonFields, to: string | null): JsonFields {
  const { style: _style, ...attrs } = own;
  if (to !== null) return { ...block, attrs: { ...attrs, style: to } };
  const { attrs: _attrs, ...rest } = block;
  if (block.type === 'heading') return { ...rest, type: 'paragraph' };
  return Object.keys(attrs).length ? { ...rest, attrs } : rest;
}

/**
 * A template with a custom style renamed, or deleted for null, in its custom styles and its
 * sections', and on each block of its content that has the style.
 */
export function withCustomStyleRenamed(
  template: TemplateFile,
  from: string,
  to: string | null,
): TemplateFile {
  return editedTemplate(renamed(jsonOf(template), from, to));
}

/** A section's styles with a custom style renamed, or deleted for null, as a template's are. */
export function withStylesRenamed(
  styles: JsonValue | undefined,
  from: string,
  to: string | null,
): JsonValue | undefined {
  return styles === undefined ? undefined : renamed(styles, from, to);
}

// A name a custom style takes in the editor: a letter, then up to 15 letters, digits and
// underscores. A stored name may hold hyphens too (`CUSTOM_STYLE_NAME`), and keeps them.
const STYLE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,15}$/;

/** Why a custom style may not take a name, or null when it may. */
export function customStyleNameError(
  name: string,
  {
    current,
    taken,
    labels,
  }: {
    /** The style's name now, which it may keep. */
    readonly current: string;
    /** The names of the scope's custom styles, its own and those it inherits. */
    readonly taken: readonly string[];
    readonly labels: { readonly styleNameTaken: string; readonly styleNameInvalid: string };
  },
): string | null {
  if (name === current) return null;
  if (!STYLE_NAME.test(name)) return labels.styleNameInvalid;
  return taken.includes(name) ? labels.styleNameTaken : null;
}
