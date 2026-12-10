// Footnotes in a version comparison. A footnote's text is in its entry in the footnote area, not
// in the block holding its marker: each entry is compared as a block of its own, keyed by its
// footnote's id, so its words are marked where they show; the block holding the marker reads the
// text of its footnotes as part of what it holds, so it is a modification when one changed; and an
// entry's change counts with that block, not on its own. A footnote deleted with its marker shows
// as the marker struck, its text the struck marker's title.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { getRegionKind } from '../model/index.js';
import { isString } from '../utils/value-guards.js';

/** The marker of a footnote in the text, and its entry in the footnote area. */
export const FOOTNOTE_MARKER = 'footnote_reference';
const FOOTNOTE_ENTRY = 'footnote_entry';

/** Whether a node is a footnote area, whose entries a comparison reads. */
export const isFootnoteArea = (node: ProseMirrorNode): boolean =>
  getRegionKind(node) === 'footnotes';

/** A footnote entry's footnote id, or null for any other node. */
export function footnoteOfEntry(node: ProseMirrorNode): string | null {
  const id: unknown = node.attrs.footnoteId;
  return node.type.name === FOOTNOTE_ENTRY && isString(id) ? id : null;
}

/**
 * The footnotes a reading leaves out with their markers (DOCE-VERSIONS-1.4): those whose every
 * marker a suggestion inserts, with suggestions read rejected, or deletes, read accepted.
 */
export function leftOutFootnotes(doc: ProseMirrorNode, suggestions: 'rejected' | 'accepted') {
  const mark = suggestions === 'rejected' ? 'insertion' : 'deletion';
  const goes = new Map<string, boolean>();
  doc.descendants((node) => {
    if (node.type.name !== FOOTNOTE_MARKER) return true;
    const id: unknown = node.attrs.footnoteId;
    if (!isString(id)) return false;
    const left = node.marks.some((each) => each.type.name === mark);
    goes.set(id, (goes.get(id) ?? true) && left);
    return false;
  });
  return new Set([...goes].flatMap(([id, left]) => (left ? [id] : [])));
}

/** The key a footnote's entry is compared by. */
export const footnoteKey = (id: string): string => `@footnote:${id}`;

/** What reading notes of a block: its footnote's id for an entry, and the footnotes it marks. */
interface NotedBlock {
  readonly key: string;
  /** For a footnote's entry: its footnote's id. */
  readonly note?: string | undefined;
  /** The footnote of each object character (`￼`) of its text, null for another object. */
  readonly objects: readonly (string | null)[];
  readonly authored: string;
  content: string;
  /** The text of the footnote of each object character of its text, null for another object. */
  objectNotes?: readonly (string | null)[];
  /** The number of the footnote of each object character of its text, null for another object. */
  objectNumbers?: readonly (number | null)[];
}

// Gives each block that marks footnotes their numbers: each footnote's place, from 1, in the order
// of the version's first citations, as the document numbers them through.
function numberFootnotes(blocks: readonly NotedBlock[]): void {
  const numbers = new Map<string, number>();
  for (const block of blocks) {
    if (!block.objects.some((id) => id !== null)) continue;
    block.objectNumbers = block.objects.map((id) => {
      if (id === null) return null;
      if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
      return numbers.get(id) ?? null;
    });
  }
}

/**
 * Adds to each block that marks footnotes their entries' text, as part of what it holds, and the
 * text of each object character's footnote, once every block of a version is read.
 */
export function readFootnoteTexts(blocks: readonly NotedBlock[]): void {
  numberFootnotes(blocks);
  const texts = new Map<string, string>();
  for (const block of blocks) if (block.note !== undefined) texts.set(block.note, block.authored);
  if (!texts.size) return;
  for (const block of blocks) {
    if (!block.objects.some((id) => id !== null)) continue;
    const notes = block.objects.map((id) => (id === null ? null : (texts.get(id) ?? '')));
    block.objectNotes = notes;
    block.content += `\u0000${notes.filter((text) => text !== null).join('\u0000')}`;
  }
}
