// Decoration sets built page by page (DOCE-PAGINATION-11.6): a document's set holds a set for each
// section, of its pages' sets, so a page's set kept by its node reaches the view as it was, and the
// view, which compares sets by identity, skips the page.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type Decoration, DecorationSet } from 'prosemirror-view';
import {
  type DocumentPage,
  documentPages,
  type PagedSection,
} from '../model/pagination/document-pages.js';

type DecorationSetConstructor = new (
  local: readonly Decoration[],
  children: readonly (number | DecorationSet)[],
) => DecorationSet;
// The set's own constructor, which ProseMirror keeps internal: local decorations, then each
// child's start, end and set. Building a container's set from its children's kept sets is what
// lets the view skip every unchanged block.
export const makeSet = DecorationSet as unknown as DecorationSetConstructor;

/** A paged document's set, from each page's set (`setOf`), placed in the page's section. */
export function pagesSet(
  doc: ProseMirrorNode,
  setOf: (page: DocumentPage) => DecorationSet,
): DecorationSet {
  const sections: (number | DecorationSet)[] = [];
  let pages: (number | DecorationSet)[] = [];
  let section: PagedSection | null = null;
  const close = () => {
    if (section && pages.length) {
      const { pos, node } = section;
      sections.push(pos, pos + node.nodeSize, new makeSet([], pages));
    }
    pages = [];
  };
  for (const page of documentPages(doc)) {
    if (page.section !== section) close();
    section = page.section;
    const set = setOf(page);
    const offset = page.pos - section.pos - 1;
    if (set !== DecorationSet.empty) pages.push(offset, offset + page.node.nodeSize, set);
  }
  close();
  return sections.length ? new makeSet([], sections) : DecorationSet.empty;
}
