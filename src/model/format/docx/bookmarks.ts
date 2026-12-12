// Internal links as Word's: a bookmark around each element a link (`#id`) or a reference in the
// document points at, named by the element's id, and links and references to it as hyperlinks to
// that bookmark, so they work in the word processor as in the editor and its print.

import { isString } from '../../../utils/value-guards.js';
import { safeHref } from '../../schema/dom-attributes.js';
import type { StoredMark, StoredNode } from '../document-format.js';
import { keepAcceptedContent, type SuggestionsMode, writtenFormats } from '../left-out.js';

/** The bookmarks a document's targets take, and the ones written so far. */
export interface Bookmarks {
  /** The element ids that links or references point at. */
  readonly targets: ReadonlySet<string>;
  /** The ids written, in order, so each is written once; its place is its bookmark's number. */
  readonly written: string[];
}

const text = <V>(value: V): string => (isString(value) ? value : '');

/**
 * The bookmark name of an element id: Word's hidden bookmarks start with `_`, and a name holds
 * letters, digits and `_` only, up to 40 characters.
 */
export const bookmarkName = (id: string): string =>
  `_${id.replaceAll(/[^A-Za-z\d_]/g, '_')}`.slice(0, 40);

/** The element id a link points at in the document: its `#id`; null for any other address. */
export function linkTarget(mark: StoredMark | undefined): string | null {
  const stored = mark?.attrs?.href;
  const href = safeHref(isString(stored) ? stored : null);
  return href?.startsWith('#') && href.length > 1 ? href.slice(1) : null;
}

/** The element id a reference to the document's own elements points at; null for any other. */
export function referenceTarget(mark: StoredMark | undefined): string | null {
  if (!mark || mark.attrs?.broken === true) return null;
  const kind = text(mark.attrs?.referenceType) || 'internal-heading';
  return kind.startsWith('internal-') ? text(mark.attrs?.target) || null : null;
}

// The targets of a node's marks and of everything it holds, into a set.
function collect(
  nodes: readonly StoredNode[] | undefined,
  into: { targets: Set<string>; present: Set<string> },
  suggestions: SuggestionsMode,
): void {
  for (const node of keepAcceptedContent(nodes, suggestions)) {
    const id = text(node.attrs?.id);
    if (id) into.present.add(id);
    for (const mark of writtenFormats(node, suggestions)) {
      const target =
        mark.type === 'link'
          ? linkTarget(mark)
          : mark.type === 'reference'
            ? referenceTarget(mark)
            : null;
      if (target) into.targets.add(target);
    }
    collect(node.content, into, suggestions);
  }
}

/**
 * The bookmarks of a document's content: every element id a link or reference points at, and the
 * ids its lists of contents' entries name.
 */
export function createBookmarks(
  content: readonly StoredNode[],
  listed: Iterable<string>,
  suggestions: SuggestionsMode,
): Bookmarks {
  const targets = new Set<string>(listed);
  const present = new Set<string>();
  collect(content, { targets, present }, suggestions);
  for (const target of targets) if (!present.has(target)) targets.delete(target);
  return { targets, written: [] };
}

/**
 * A written block with a bookmark around its first paragraph's text when the block is a target;
 * as it is otherwise, or when its target was written already or it holds no paragraph.
 */
export function withBookmark(xml: string, node: StoredNode, bookmarks: Bookmarks): string {
  const id = text(node.attrs?.id);
  if (!id || !bookmarks.targets.has(id) || bookmarks.written.includes(id)) return xml;
  const start = /<w:p>(?:<w:pPr>.*?<\/w:pPr>)?/.exec(xml);
  const end = start ? xml.indexOf('</w:p>', start.index) : -1;
  if (!start || end < 0) return xml;
  bookmarks.written.push(id);
  const number = String(bookmarks.written.length);
  const after = start.index + start[0].length;
  return [
    xml.slice(0, after),
    `<w:bookmarkStart w:id="${number}" w:name="${bookmarkName(id)}"/>`,
    xml.slice(after, end),
    `<w:bookmarkEnd w:id="${number}"/>`,
    xml.slice(end),
  ].join('');
}
