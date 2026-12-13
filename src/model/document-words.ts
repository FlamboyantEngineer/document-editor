// How many words a document's content holds, and how long it takes to read.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { createPreviousDocument, visitChildChanges } from '../utils/changed-children.js';
import { projectedHeaderRows } from './pagination/table-headers.js';
import { getRegionKind } from './schema/document-structure.js';

/** How many words a text holds: its runs of characters other than spaces. */
export function countTextWords(text: string): number {
  return text.match(/\S+/g)?.length ?? 0;
}

/** How many words and characters a document's body holds. */
export interface DocumentCounts {
  readonly words: number;
  /** Its text's characters, an inline object counting one. */
  readonly characters: number;
}

/** Text for word counting. An inline object occupies one space, including an equation whose
 * source text is stored inside the object. Adjacent marked text stays one word. */
export function textForCounts(node: ProseMirrorNode, from: number, to: number): string {
  let text = '';
  node.nodesBetween(from, to, (child, pos) => {
    if (child.isText) {
      text += child.text?.slice(Math.max(0, from - pos), to - pos) ?? '';
    } else if (child.isInline) {
      text += ' ';
      return false;
    } else if (child.isTextblock && text.length) text += ' ';
    return true;
  });
  return text;
}

const totals = new WeakMap<ProseMirrorNode, DocumentCounts>();
const previousDocument = createPreviousDocument();
const empty = { words: 0, characters: 0 };

function countBlock(block: ProseMirrorNode, previous: ProseMirrorNode | null): DocumentCounts {
  const cached = totals.get(block);
  if (cached) return cached;
  const region = getRegionKind(block);
  if (region === 'header' || region === 'footer') return empty;
  let counts: DocumentCounts;
  if (block.isTextblock) {
    const text = textForCounts(block, 0, block.content.size);
    counts = { words: countTextWords(text), characters: text.length };
  } else {
    counts = countContainer(block, previous?.type === block.type ? previous : null);
  }
  totals.set(block, counts);
  return counts;
}

// A projected table can repeat rows already counted on an earlier page. Which rows are copies
// depends on the parent, so never cache a zero against a row shared with the original table.
function countContainer(node: ProseMirrorNode, previous: ProseMirrorNode | null): DocumentCounts {
  const copies = projectedHeaderRows(node) ?? 0;
  // Compare sections by index. Several sections can change together in a single edit.
  if (
    node.type === node.type.schema.topNodeType ||
    copies ||
    (previous && projectedHeaderRows(previous))
  ) {
    let words = 0;
    let characters = 0;
    node.forEach((child, _offset, index) => {
      if (index < copies) return;
      const counts = countBlock(child, previous?.maybeChild(index) ?? null);
      words += counts.words;
      characters += counts.characters;
    });
    return { words, characters };
  }
  const before = previous && totals.get(previous);
  let { words, characters } = before ?? empty;
  visitChildChanges(node, before ? previous : null, (child, replaced, sign) => {
    const counts = countBlock(child, replaced);
    words += sign * counts.words;
    characters += sign * counts.characters;
  });
  return { words, characters };
}

/** The words and characters of a document's body and footnotes, without page headers and footers. */
export function countDocument(doc: ProseMirrorNode): DocumentCounts {
  const known = totals.get(doc);
  return Object.freeze(known ?? countBlock(doc, previousDocument(doc)));
}

/** The words in a document's text, its footnotes included and its page headers and footers not. */
export function countWords(doc: ProseMirrorNode): number {
  return countDocument(doc).words;
}

/** The whole minutes reading some words takes, at least one, at a pace of words a minute. */
export function estimateReadingMinutes(words: number, wordsPerMinute = 200): number {
  return Math.max(1, Math.ceil(words / wordsPerMinute));
}
