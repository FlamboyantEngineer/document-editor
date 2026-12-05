// The low-level steps of writing a schema's output specs as HTML text without a DOM, shared by the
// static HTML writer and the print tree: reading a spec's tag and attributes, escaping, and the
// elements written with no closing tag.

import type { DOMOutputSpec } from 'prosemirror-model';
import { isFields, isString } from '../utils/value-guards.js';

/** An output spec's element: its tag and attributes by local name, and the children after them. */
interface OutputSpecElement {
  readonly tag: string;
  /** The attributes in order, those without a value left out. */
  readonly attrs: [string, string][];
  /** The children: output specs, and `0` for the content hole. */
  readonly children: readonly OutputChild[];
}

/** A child in an output spec: a nested spec, or `0` for the content hole. */
type OutputChild = DOMOutputSpec | 0;

// A static render writes text and element arrays; a DOM node it cannot write.
const isOutputChild = (value: unknown): value is OutputChild =>
  value === 0 || isString(value) || Array.isArray(value);

const isOutputChildren = (values: readonly unknown[]): values is readonly OutputChild[] =>
  values.every(isOutputChild);

/** How text is escaped: `nbsp` writes a no-break space as `&nbsp;`, as `innerHTML` does. */
interface EscapeOptions {
  readonly nbsp?: boolean | undefined;
}

/** The elements HTML writes with no closing tag. */
export const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

const STATIC_ONLY = 'A static render needs output specs, not DOM nodes.';

const localName = (name: string) => name.split(' ').pop() ?? name;

/**
 * The element an output spec that is not text describes. A namespaced tag or attribute (`ns name`)
 * is read by its local name. A spec that is a DOM node cannot be written without a DOM.
 */
export function readOutputSpec(spec: DOMOutputSpec): OutputSpecElement {
  if (!Array.isArray(spec)) throw new Error(STATIC_ONLY);
  const [name, ...rest] = spec as readonly unknown[];
  const first = rest[0];
  const children = isFields(first) ? rest.slice(1) : rest;
  if (!isOutputChildren(children)) throw new Error(STATIC_ONLY);
  if (!isFields(first)) return { tag: localName(String(name)), attrs: [], children };
  const attrs = Object.entries(first)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]): [string, string] => [localName(key), String(value)]);
  return { tag: localName(String(name)), attrs, children };
}

/** Text escaped for HTML content. */
export function escapeHtmlText(text: string, { nbsp = false }: EscapeOptions = {}): string {
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return nbsp ? escaped.replaceAll('\u00A0', '&nbsp;') : escaped;
}

/** Text escaped for a double-quoted HTML attribute value. */
export function escapeHtmlAttribute(text: string, options: EscapeOptions = {}): string {
  return escapeHtmlText(text, options).replaceAll('"', '&quot;');
}
