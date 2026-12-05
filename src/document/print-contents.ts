// A list of contents drawn from the pages' layout (DOCE-PAGINATION-13.14): the list's element with
// the hooks its view puts on it, and its title and rows from the parts the view draws, on the
// engine's lines.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type ContentsPart, contentsParts, propertiesStyle } from '../engine/contents-view.js';
import type { CatalogEntry } from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import type { PagesLayoutContents } from './pages-layout.js';
import { type PrintElement, printElement, type PrintTree } from './print-tree.js';

const contentsTree = ({ tag, attrs, children }: ContentsPart): PrintElement =>
  printElement(
    tag,
    attrs,
    children.map((child): PrintTree => (isString(child) ? { text: child } : contentsTree(child))),
  );

/** Draws a list of contents as the pages drew it, on the element its node draws, if they did. */
export function contentsHooks(
  element: PrintElement,
  node: ProseMirrorNode,
  printed: PagesLayoutContents | undefined,
): void {
  if (!printed) return;
  const own = element.attrs.get('class');
  element.attrs.set('class', own ? `${own} de-contents` : 'de-contents');
  element.attrs.set('data-contents-type', printed.type);
  const style = propertiesStyle(printed.properties.list);
  const before = element.attrs.get('style');
  if (style) element.attrs.set('style', before ? `${before}; ${style}` : style);
  const href = (_entry: CatalogEntry, index: number) => printed.hrefs[index] ?? null;
  element.children = contentsParts(node, { ...printed, href }).map(contentsTree);
}
