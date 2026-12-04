// The footnote entries a change of a room's content suggests or takes back with their markers
// (DOCE-COLLAB-6.6, DOCE-SUGGESTIONS-1.5): a footnote is suggested by its marker, and its entry
// follows the marker, so the entry comes with a marker suggested in the change and goes with one.

import type { Node } from 'prosemirror-model';
import { isString } from '../utils/value-guards.js';
import { readOncePerNode } from './node-readings.js';

/** The writers of a change's suggested footnotes, by footnote id, for entries that come and go. */
export interface FootnoteSuggestions {
  readonly come: ReadonlyMap<string, string | null>;
  readonly gone: ReadonlyMap<string, string | null>;
}

const footnoteIdOf = (node: Node): string | null => {
  const id: unknown = node.attrs.footnoteId;
  return isString(id) && id ? id : null;
};

// The attributes of the insertion a marker is in: its own mark, or the nearest block around it
// suggested as an insertion whole, as a table another writer typed a footnote into, whose
// withdrawal or rejection takes the marker, and so its entry, with it.
function insertionOf(doc: Node, node: Node, pos: number): Readonly<Record<string, unknown>> | null {
  const mark = node.marks.find((each) => each.type.name === 'insertion');
  if (mark) return mark.attrs;
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const block = $pos.node(depth);
    if (block.attrs.suggestionSplitKind === 'insertion') return block.attrs;
  }
  return null;
}

type Marker = { suggested: boolean; author: string | null };

// Each footnote a document cites, by id, with the writer of the insertion its marker is in, if any.
const markers = readOncePerNode((doc: Node): ReadonlyMap<string, Marker> => {
  const found = new Map<string, Marker>();
  doc.descendants((node, pos) => {
    if (node.type.name !== 'footnote_reference') return !node.isText;
    const id = footnoteIdOf(node);
    const insertion = insertionOf(doc, node, pos);
    const author: unknown = insertion?.dataAuthor;
    if (id && !found.has(id))
      found.set(id, {
        suggested: insertion !== null,
        author: isString(author) ? author : null,
      });
    return false;
  });
  return found;
});

/**
 * The footnotes a change suggests, whose marker it inserts as a suggestion, and those whose
 * suggested marker it takes away, each with the writer of its marker's insertion.
 */
export function readFootnoteSuggestions(before: Node, after: Node): FootnoteSuggestions {
  const was = markers(before);
  const is = markers(after);
  const come = new Map<string, string | null>();
  const gone = new Map<string, string | null>();
  for (const [id, marker] of is) if (marker.suggested && !was.has(id)) come.set(id, marker.author);
  for (const [id, marker] of was) if (marker.suggested && !is.has(id)) gone.set(id, marker.author);
  return { come, gone };
}

/** The footnote a footnote entry belongs to, or null for any other node. */
export const entryFootnote = (node: Node): string | null =>
  node.type.name === 'footnote_entry' ? footnoteIdOf(node) : null;

/** An inline node as stored, without its mark set. */
export const storedInline = (node: Node): Node => node.mark([]);
