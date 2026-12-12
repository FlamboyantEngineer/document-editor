// Objects in a version comparison, drawn as what changed rather than as the text inside them. An
// object in a line with text of its own, an equation, is marked whole as a word is when text inside
// it changed, never in its words; an object a block's text keeps whose attributes changed, a
// mention's person or a picture's source, is marked as a replaced word. A block without lines of
// text of its own, a figure's picture, a display equation, a rule or a page break, is marked whole.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { VersionChange } from './version-compare.js';

/** A run of a changed block marked whole: an object in a line, inserted or changed. */
interface ObjectMark {
  readonly kind: 'insertion' | 'modification';
  readonly from: number;
  readonly to: number;
  /** For a changed object, what it was: an equation's older text, or the older object. */
  readonly previous?: string | ProseMirrorNode | undefined;
}

/** What changed inside a block's objects with text of their own. */
export interface ObjectEdits {
  /** Whether a position is inside such an object, so its words are not marked. */
  readonly inside: (pos: number) => boolean;
  /** The deleted runs, by their index among the segments, deleted inside one such object. */
  readonly deletedInside: ReadonlySet<number>;
  /** Each such object whose text changed, marked whole. */
  readonly marks: readonly ObjectMark[];
}

const NO_EDITS: ObjectEdits = { inside: () => false, deletedInside: new Set(), marks: [] };

/** A block without lines of text of its own, marked whole when it changed. */
export function isObjectBlock(node: ProseMirrorNode): boolean {
  return (
    node.isBlock &&
    (node.isLeaf ||
      node.type.name === 'figure' ||
      (node.isTextblock && node.type.spec.atom === true))
  );
}

// The objects in a line that hold text of their own, such as an equation, in a change's parts.
function textObjects(doc: ProseMirrorNode, change: VersionChange) {
  const found: { from: number; to: number }[] = [];
  for (const { from, to } of change.parts) {
    if (to > doc.content.size) continue;
    doc.nodesBetween(from, to, (node, pos) => {
      if (node.isInline && node.isAtom && !node.isLeaf)
        found.push({ from: pos, to: pos + node.nodeSize });
      return !node.isInline;
    });
  }
  return found;
}

interface Tally {
  kept: number;
  inserted: number;
  deleted: number;
  /** The object's older text: what it kept and what was deleted inside it, in order. */
  older: string;
}

/**
 * What changed inside a changed block's objects with text of their own: each one with an inserted
 * or deleted character marked whole, an insertion when it holds nothing kept, and the runs deleted
 * inside one, which show as its change, not as deleted words.
 */
export function objectEdits(change: VersionChange, doc: ProseMirrorNode): ObjectEdits {
  const objects = textObjects(doc, change);
  if (!objects.length || !change.segments.length) return NO_EDITS;
  const find = (pos: number | undefined) =>
    pos === undefined ? undefined : objects.find((each) => pos >= each.from && pos < each.to);
  const tallies = new Map<{ from: number; to: number }, Tally>();
  const tally = (object: { from: number; to: number }) => {
    let found = tallies.get(object);
    if (!found) tallies.set(object, (found = { kept: 0, inserted: 0, deleted: 0, older: '' }));
    return found;
  };
  const deletedInside = new Set<number>();
  let index = 0;
  change.segments.forEach((segment, at) => {
    if (segment.kind === 'deleted') {
      const before = find(change.positions[index - 1]);
      if (before && before === find(change.positions[index])) {
        deletedInside.add(at);
        tally(before).deleted += 1;
        tally(before).older += segment.text;
      }
      return;
    }
    for (const character of segment.text) {
      const object = find(change.positions[index]);
      index += character.length;
      if (!object) continue;
      const counted = tally(object);
      if (segment.kind === 'inserted') counted.inserted += 1;
      else {
        counted.kept += 1;
        counted.older += character;
      }
    }
  });
  const marks: ObjectMark[] = [];
  for (const [{ from, to }, { kept, inserted, deleted, older }] of tallies) {
    if (!inserted && !deleted) continue;
    if (kept || deleted) marks.push({ kind: 'modification', from, to, previous: older });
    else marks.push({ kind: 'insertion', from, to });
  }
  return { inside: (pos) => find(pos) !== undefined, deletedInside, marks };
}

/**
 * Pair the objects kept by a comparison. The object indices count objects, while ProseMirror
 * positions, like string offsets, count UTF-16 code units (DOCE-VERSIONS-2.1).
 */
export function* keptObjects(change: Pick<VersionChange, 'segments' | 'positions' | 'text'>) {
  let older = 0;
  let newer = 0;
  let index = 0;
  const read = change.segments.length
    ? change.segments
    : [{ kind: 'kept' as const, text: change.text }];
  for (const { kind, text } of read) {
    // Both indexOf and length use UTF-16 offsets, even when emoji precede an object.
    for (let at = text.indexOf('￼'); at >= 0; at = text.indexOf('￼', at + 1)) {
      const pos = change.positions[index + at];
      if (kind === 'kept' && pos !== undefined) yield { older, newer, pos };
      if (kind !== 'inserted') older += 1;
      if (kind !== 'deleted') newer += 1;
    }
    if (kind !== 'deleted') index += text.length;
  }
}

/**
 * The objects a changed block's text keeps whose attributes changed, each marked as replaced, with
 * the older object it replaced, paired through the object characters the text keeps.
 */
export function changedObjectMarks(change: VersionChange): ObjectMark[] {
  const changed = new Set(change.changedObjects ?? []);
  if (!changed.size) return [];
  const marks: ObjectMark[] = [];
  for (const { older, pos } of keptObjects(change)) {
    if (!changed.has(pos)) continue;
    const previous = change.previousObjects?.[older];
    marks.push({ kind: 'modification', from: pos, to: pos + 1, previous });
  }
  return marks;
}

/** An object a deleted run held: the object, and, for a footnote's marker, its text and number. */
export interface DeletedObject {
  readonly node: ProseMirrorNode | null;
  /** For a footnote's marker: its footnote's text. */
  readonly note: string | null;
  /** For a footnote's marker: its number in the older version. */
  readonly number: number | null;
}

/**
 * For each deleted run of a changed block's text, by its index among the segments, the objects it
 * deleted, in order, from the older version's objects and footnotes.
 */
export function deletedObjects(change: VersionChange): Map<number, DeletedObject[]> {
  const found = new Map<number, DeletedObject[]>();
  const { previousObjects, previousNotes, previousNoteNumbers } = change;
  if (!previousObjects?.length && !previousNotes?.length) return found;
  let object = 0;
  change.segments.forEach((segment, index) => {
    if (segment.kind === 'inserted') return;
    for (const character of segment.text) {
      if (character !== '￼') continue;
      const deleted: DeletedObject = {
        node: previousObjects?.[object] ?? null,
        note: previousNotes?.[object] ?? null,
        number: previousNoteNumbers?.[object] ?? null,
      };
      object += 1;
      if (segment.kind === 'deleted') found.set(index, [...(found.get(index) ?? []), deleted]);
    }
  });
  return found;
}
