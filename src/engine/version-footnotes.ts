// Footnotes in a version comparison. A footnote's text is in its entry in the footnote area, not
// in the block holding its marker: each entry is compared as a block of its own, keyed by its
// footnote's id, so its words are marked where they show; the block holding the marker reads the
// text of its footnotes as part of what it holds, so it is a modification when one changed; and an
// entry's change counts with that block, not on its own. A footnote deleted with its marker shows
// as the marker struck, its text the struck marker's title.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { regionKind } from '../model/index.js';

/** The marker of a footnote in the text, and its entry in the footnote area. */
export const FOOTNOTE_MARKER = 'footnote_reference';
const FOOTNOTE_ENTRY = 'footnote_entry';

/** Whether a node is a footnote area, whose entries a comparison reads. */
export const isFootnoteArea = (node: ProseMirrorNode): boolean => regionKind(node) === 'footnotes';

/** A footnote entry's footnote id, or null for any other node. */
export function footnoteOfEntry(node: ProseMirrorNode): string | null {
  const id: unknown = node.attrs.footnoteId;
  return node.type.name === FOOTNOTE_ENTRY && typeof id === 'string' ? id : null;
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
}

/**
 * Adds to each block that marks footnotes their entries' text, as part of what it holds, and the
 * text of each object character's footnote, once every block of a version is read.
 */
export function readFootnoteTexts(blocks: readonly NotedBlock[]): void {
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

/**
 * For each deleted run of a block's text, by its index among the block's segments, the text of
 * the footnotes whose markers it deleted, in order; from the older version's `objectNotes`.
 */
export function deletedFootnotes(
  segments: readonly { readonly kind: string; readonly text: string }[],
  objectNotes: readonly (string | null)[] | undefined,
): Map<number, string[]> {
  const found = new Map<number, string[]>();
  if (!objectNotes?.some((text) => text !== null)) return found;
  let object = 0;
  segments.forEach((segment, index) => {
    if (segment.kind === 'inserted') return;
    for (const character of segment.text) {
      if (character !== '￼') continue;
      const text = objectNotes[object];
      object += 1;
      if (segment.kind === 'deleted' && typeof text === 'string')
        found.set(index, [...(found.get(index) ?? []), text]);
    }
  });
  return found;
}
