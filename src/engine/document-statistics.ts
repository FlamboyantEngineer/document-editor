// What a status bar reports about a document: how many pages it is laid out on, which one holds the
// caret, and how many words its body, its footnotes and the selection hold. Page headers and footers are left
// out, and so are the header rows a split table repeats on later pages. Each block's count is kept
// for as long as the block is, so a long document is counted again only where it changed.

import type { EditorState } from 'prosemirror-state';
import { countTextWords, countWords, textForCounts } from '../model/document-words.js';
import { getRegionKind } from '../model/schema/document-structure.js';
import { getPageMap, type PageMap } from '../pagination/page-map.js';

/** A document's pages and words, as a status bar reports them. */
export interface DocumentStatistics {
  /** The pages the document is laid out on; 1 for a document in the web layout. */
  readonly pages: number;
  /** The page holding the selection's head, counted from 1. */
  readonly page: number;
  /** The words of the document's body and footnotes. */
  readonly words: number;
  /** The words the selection holds, or null for a caret or a selection holding none. */
  readonly selectedWords: number | null;
}

/**
 * The words of the document's body and footnotes and of the selection, as `getDocumentStatistics`
 * counts them, without reading the pages.
 */
export function countDocumentWords(
  state: EditorState,
): Pick<DocumentStatistics, 'words' | 'selectedWords'> {
  const { doc, selection } = state;
  const words = countWords(doc);
  const selected = selection.empty
    ? 0
    : selection.ranges.reduce((sum, { $from, $to }) => {
        const depth = $from.sharedDepth($to.pos);
        const start = $from.start(depth);
        const node = $from.node(depth);
        const from = $from.pos - start;
        const to = $to.pos - start;
        if (from === 0 && to === node.content.size && getRegionKind(node) === 'content')
          return sum + countWords(node);
        const text = textForCounts(node, from, to);
        return sum + countTextWords(text);
      }, 0);
  return { words, selectedWords: selected > 0 ? selected : null };
}

/**
 * The document's pages and words, and where the selection is among them; the pages those of
 * `pages`, the state's layout by default (`getPageMap`).
 */
export function getDocumentStatistics(
  state: EditorState,
  pages: PageMap = getPageMap(state),
): DocumentStatistics {
  const count = pages.pages().length;
  const page = pages.pageAt(state.selection.head)?.number ?? 1;
  return { pages: Math.max(count, 1), page, ...countDocumentWords(state) };
}
