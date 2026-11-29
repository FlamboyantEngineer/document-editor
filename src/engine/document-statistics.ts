// What a status bar reports about a document: how many pages it is laid out on, which one holds the
// caret, and how many words its body, its footnotes and the selection hold. Page headers and footers are left
// out, and so are the header rows a split table repeats on later pages. Each block's count is kept
// for as long as the block is, so a long document is counted again only where it changed.

import type { Node } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { countTextWords, documentRegions, type RegionKind } from '../model/index.js';
import { type PageMap, pageMap } from '../pagination/page-map.js';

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

// A textblock's text, with each inline node that is not text, and the text inside one such as a
// footnote, set apart by spaces.
function inlineText(node: Node): string {
  let text = '';
  node.forEach((child) => {
    if (child.isText) text += child.text ?? '';
    else text += child.childCount > 0 ? ` ${inlineText(child)} ` : ' ';
  });
  return text;
}

const blockWords = new WeakMap<Node, number>();

// The words of a block, counted once for each block node.
function wordsOf(block: Node): number {
  const known = blockWords.get(block);
  if (known !== undefined) return known;
  let words = 0;
  if (block.isTextblock) words = countTextWords(inlineText(block));
  else {
    block.forEach((child) => {
      words += wordsOf(child);
    });
  }
  blockWords.set(block, words);
  return words;
}

const BODY_REGIONS: ReadonlySet<RegionKind> = new Set(['content', 'footnotes']);

const documentWords = new WeakMap<Node, number>();

// The words of a document's body and footnotes, counted in one pass over its blocks once for each
// document, so the parts that report them on one state share the pass.
function wordsIn(doc: Node): number {
  const known = documentWords.get(doc);
  if (known !== undefined) return known;
  let words = 0;
  for (const region of documentRegions(doc, BODY_REGIONS)) {
    region.node.forEach((block) => {
      words += wordsOf(block);
    });
  }
  documentWords.set(doc, words);
  return words;
}

/**
 * The document's pages and words, and where the selection is among them; the pages those of
 * `pages`, the state's layout by default (`pageMap`).
 */
export function documentStatistics(
  state: EditorState,
  pages: PageMap = pageMap(state),
): DocumentStatistics {
  const { doc, selection } = state;
  const words = wordsIn(doc);
  const count = pages.pages().length;
  const page = pages.pageAt(selection.head)?.number ?? 1;
  const selected = selection.empty
    ? 0
    : selection.ranges.reduce((sum, { $from, $to }) => {
        const depth = $from.sharedDepth($to.pos);
        const start = $from.start(depth);
        const text = $from.node(depth).textBetween($from.pos - start, $to.pos - start, ' ', ' ');
        return sum + countTextWords(text);
      }, 0);
  return { pages: Math.max(count, 1), page, words, selectedWords: selected > 0 ? selected : null };
}
