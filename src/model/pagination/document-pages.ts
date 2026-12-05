// The pages of a paged document, each with its section and where it is, read in one walk and kept
// by document, so the plugins and readers that visit every page share that walk; work kept by
// page node then costs an unchanged page one lookup.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { isString } from '../../utils/value-guards.js';

/** The template section a page section is laid out in (`sectionName`); null for the template's own. */
export function sectionScope(section: ProseMirrorNode): string | null {
  const name: unknown = section.attrs.sectionName;
  return isString(name) ? name : null;
}

/** A page section of a paged document. */
export interface PagedSection {
  readonly node: ProseMirrorNode;
  /** Where the section node starts. */
  readonly pos: number;
  /** Its index among the document's page sections, from 0. */
  readonly index: number;
  /** The template section it is laid out in (`sectionScope`). */
  readonly scope: string | null;
}

/** A page of a paged document. */
export interface DocumentPage {
  readonly node: ProseMirrorNode;
  /** Where the page node starts. */
  readonly pos: number;
  /** Its index among the document's pages, from 0. */
  readonly index: number;
  /** Its index among its section's pages, from 0. */
  readonly inSection: number;
  readonly section: PagedSection;
}

const kept = new WeakMap<ProseMirrorNode, readonly DocumentPage[]>();

/** The pages of a paged document, each section's in order, read once per document. */
export function documentPages(doc: ProseMirrorNode): readonly DocumentPage[] {
  const known = kept.get(doc);
  if (known) return known;
  const pages: DocumentPage[] = [];
  let index = 0;
  doc.forEach((node, pos) => {
    if (node.type.name !== 'page_section') return;
    const section = { node, pos, index, scope: sectionScope(node) };
    index += 1;
    node.forEach((page, offset, inSection) => {
      pages.push({ node: page, pos: pos + 1 + offset, index: pages.length, inSection, section });
    });
  });
  kept.set(doc, pages);
  return pages;
}

/** The page whose node holds a position, from its start on, by bisection; null for none. */
export function pageHolding(doc: ProseMirrorNode, pos: number): DocumentPage | null {
  const pages = documentPages(doc);
  let low = 0;
  let high = pages.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const page = pages[middle];
    if (!page) return null;
    if (pos < page.pos) high = middle - 1;
    else if (pos >= page.pos + page.node.nodeSize) low = middle + 1;
    else return page;
  }
  return null;
}
