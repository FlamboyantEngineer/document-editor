// How many words a document's content holds, and how long it takes to read.

import type { Node as ProseMirrorNode } from 'prosemirror-model';

const REGIONS = new Set(['page_header', 'page_footer']);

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

const blockCounts = new WeakMap<ProseMirrorNode, DocumentCounts>();

// A block's counts, counted once for each block node.
export function countsOf(block: ProseMirrorNode): DocumentCounts {
  const known = blockCounts.get(block);
  if (known) return known;
  let words = 0;
  let characters = 0;
  if (block.isTextblock) {
    const text = textForCounts(block, 0, block.content.size);
    words = countTextWords(text);
    characters = text.length;
  } else {
    block.forEach((child) => {
      const inner = countsOf(child);
      words += inner.words;
      characters += inner.characters;
    });
  }
  const counts = { words, characters };
  blockCounts.set(block, counts);
  return counts;
}

/** The words in a document's text, its footnotes included and its page headers and footers not. */
export function countWords(doc: ProseMirrorNode): number {
  let words = 0;
  doc.descendants((node) => {
    if (REGIONS.has(node.type.name)) return false;
    if (!node.isTextblock) return true;
    words += countsOf(node).words;
    return false;
  });
  return words;
}

/** The whole minutes reading some words takes, at least one, at a pace of words a minute. */
export function estimateReadingMinutes(words: number, wordsPerMinute = 200): number {
  return Math.max(1, Math.ceil(words / wordsPerMinute));
}
