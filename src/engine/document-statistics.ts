// What a status bar reports about a document: how many pages it is laid out on, which one holds the
// caret, and how many words its body, its footnotes and the selection hold. Page headers and footers are left
// out, and so are the header rows a split table repeats on later pages. Each block's count is kept
// for as long as the block is, so a long document is counted again only where it changed.

import type { Node } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { countTextWords, listDocumentRegions, type RegionKind } from '../model/index.js';
import { getPageMap, type PageMap } from '../pagination/page-map.js';
import { type ChildCounts, previousVersion, sumChildren } from './child-sums.js';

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

const wordsByDocument = new WeakMap<Node, number>();
const regionWords: ChildCounts = new WeakMap();
const recentDocuments: Node[] = [];
const regionsByDocument = new WeakMap<Node, readonly Node[]>();

// A document's body and footnote regions, kept for the next version to compare with.
function bodyRegions(doc: Node): readonly Node[] {
  const known = regionsByDocument.get(doc);
  if (known) return known;
  const regions = listDocumentRegions(doc, BODY_REGIONS).map((region) => region.node);
  regionsByDocument.set(doc, regions);
  return regions;
}

// The words of a document's body and footnotes, counted once for each document, so the parts that
// report them on one state share the count; each region is compared with its version in the
// document counted before, so the blocks a key left alone are not looked up one by one.
function wordsIn(doc: Node): number {
  const known = wordsByDocument.get(doc);
  if (known !== undefined) return known;
  const previous = previousVersion(recentDocuments, doc);
  const before = previous ? bodyRegions(previous) : [];
  let words = 0;
  bodyRegions(doc).forEach((region, index) => {
    words += sumChildren(region, before[index], { kept: regionWords, count: wordsOf });
  });
  wordsByDocument.set(doc, words);
  return words;
}

/**
 * The words of the document's body and footnotes and of the selection, as `getDocumentStatistics`
 * counts them, without reading the pages.
 */
export function countDocumentWords(
  state: EditorState,
): Pick<DocumentStatistics, 'words' | 'selectedWords'> {
  const { doc, selection } = state;
  const selected = selection.empty
    ? 0
    : selection.ranges.reduce((sum, { $from, $to }) => {
        const depth = $from.sharedDepth($to.pos);
        const start = $from.start(depth);
        const text = $from.node(depth).textBetween($from.pos - start, $to.pos - start, ' ', ' ');
        return sum + countTextWords(text);
      }, 0);
  return { words: wordsIn(doc), selectedWords: selected > 0 ? selected : null };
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
