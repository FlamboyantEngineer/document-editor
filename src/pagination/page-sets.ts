// Decoration sets built page by page (DOCE-PAGINATION-11.6): a document's set holds a set for each
// section, of its pages' sets, so a page's set kept by its node reaches the view as it was, and the
// view, which compares sets by identity, skips the page.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { DecorationSet } from 'prosemirror-view';
import {
  type DocumentPage,
  documentPages,
  type PagedSection,
} from '../model/pagination/document-pages.js';
import { makeSet } from './view-internals.js';

export { makeSet };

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
      sections.push(pos, pos + node.nodeSize, makeSet([], pages));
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
  return sections.length ? makeSet([], sections) : DecorationSet.empty;
}
