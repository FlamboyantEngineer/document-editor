// The decorations that show a version's changes on a document: each changed block marked with its
// kind (`data-diff-change`) for a change bar beside it, the words of a block whose text changed
// marked by the kind of change on their line (`data-diff-line`), for a bar beside each line that
// changed, and, in markup, the words a block gained and lost, and the blocks it lost, in place. The
// decorations of a block's own change are told apart from those of the blocks deleted before or
// after it, so one block's change shows again without drawing the others.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Decoration, DecorationSet } from 'prosemirror-view';
import type { DomAttributes } from '../model/schema/dom-attributes.js';
import { isString } from '../utils/value-guards.js';
import type { Writable } from '../utils/writable.js';
import type { VersionChange } from './version-compare.js';
import { deletedBlockWidgets } from './version-deleted-widgets.js';
import { deletedWords, OWN } from './version-deleted-words.js';
import {
  changedObjectMarks,
  type DeletedObject,
  deletedObjects,
  isObjectBlock,
  type ObjectEdits,
  objectEdits,
} from './version-objects.js';
import type { VersionSpan } from './version-scope.js';

/** How changes show: change bars only, or bars with the changed text marked in place. */
export type VersionChangeDisplay = 'bars' | 'markup';

const CHANGE_ATTR = 'data-diff-change';
const LINE_ATTR = 'data-diff-line';

/** What changed in a block whose text changed: a run of its text, or where text was deleted. */
export interface ChangeLineMark {
  readonly kind: 'insertion' | 'deletion' | 'modification';
  readonly from: number;
  /** Where the run ends; the same as `from` where text was deleted. */
  readonly to: number;
  /** For a deletion: the text deleted there. */
  readonly text: string;
  /** For a deletion: the text of each footnote whose marker it deleted, in order. */
  readonly notes?: readonly string[] | undefined;
  /** For a deletion: each object it deleted, in order. */
  readonly objects?: readonly DeletedObject[] | undefined;
  /** Whether the run is an object marked whole (DOCE-VERSIONS-2.1). */
  readonly object?: boolean | undefined;
  /** For an object changed: an equation's older text, or the older object, drawn struck before it. */
  readonly previous?: string | ProseMirrorNode | undefined;
}

// The positions of a change's segments in the newer version: where each starts, and its runs.
function segmentAt(change: VersionChange, index: number, start: number) {
  return change.positions[index] ?? (change.positions[index - 1] ?? start - 1) + 1;
}

const NO_OBJECT_EDITS: ObjectEdits = { inside: () => false, deletedInside: new Set(), marks: [] };

/**
 * The runs of text a block whose text changed gained, and where it lost text, each by its kind: a
 * run inserted, a run deleted, or a run replaced, which is a modification on the inserted run.
 * Given the document, an object whose text changed, such as an equation, is one run marked whole
 * (`object`), and an object kept whose attributes changed a replaced run of its own.
 */
export function listChangeLineMarks(
  change: VersionChange,
  doc?: ProseMirrorNode,
): ChangeLineMark[] {
  const edits = doc ? objectEdits(change, doc) : NO_OBJECT_EDITS;
  const marks: ChangeLineMark[] = [];
  const start = (change.parts[0]?.from ?? 0) + 1;
  const { segments } = change;
  const deleted = deletedObjects(change);
  let index = 0;
  segments.forEach((segment, at) => {
    const replaced =
      segments[at - 1]?.kind === (segment.kind === 'inserted' ? 'deleted' : 'inserted') ||
      segments[at + 1]?.kind === (segment.kind === 'inserted' ? 'deleted' : 'inserted');
    if (segment.kind === 'deleted') {
      const pos = segmentAt(change, index, start);
      // A replaced run's bar is its inserted run's; a run deleted inside an object is its change.
      if (!replaced && !edits.deletedInside.has(at))
        marks.push(deletionMark(pos, segment.text, deleted.get(at)));
      return;
    }
    const length = segment.text.length;
    if (segment.kind === 'inserted') {
      const inserted = change.positions
        .slice(index, index + length)
        .filter((pos) => !edits.inside(pos));
      for (const [from, to] of ranges(inserted)) {
        marks.push({ kind: replaced ? 'modification' : 'insertion', from, to, text: '' });
      }
    }
    index += length;
  });
  for (const mark of [...edits.marks, ...changedObjectMarks(change)]) {
    marks.push({ ...mark, text: '', object: true });
  }
  return marks;
}

// Where a block lost a run of text, with the objects the run held.
function deletionMark(
  pos: number,
  text: string,
  objects: readonly DeletedObject[] | undefined,
): ChangeLineMark {
  const notes = (objects ?? []).flatMap((each) => (each.note === null ? [] : [each.note]));
  const changeLineMark: Writable<ChangeLineMark> = { kind: 'deletion', from: pos, to: pos, text };
  if (notes.length) changeLineMark.notes = notes;
  if (objects?.length) changeLineMark.objects = objects;
  return changeLineMark;
}

// Whether the document still shows `text` at `pos` as text suggested for deletion: a comparison
// that counts suggestions as accepted reads it as deleted, and inline markup shows it once, as the
// suggestion, not again as a deleted run. The comparison may delete only part of what a suggestion
// replaced, such as "one" of "one second" replaced by "two seconds", so the run is looked for in
// the whole run suggested for deletion around `pos`.
function showsAsSuggestedDeletion(doc: ProseMirrorNode, pos: number, text: string): boolean {
  const suggested = (at: number) => {
    const node = at >= 0 && at < doc.content.size ? doc.nodeAt(at) : null;
    return node?.isText === true && node.marks.some((mark) => mark.type.name === 'deletion');
  };
  let from = pos;
  while (suggested(from - 1)) from -= 1;
  let to = pos;
  while (suggested(to)) to += 1;
  return text.length > 0 && from < to && doc.textBetween(from, to).includes(text);
}

// Runs of consecutive positions, as ranges.
function ranges(positions: readonly number[]): [number, number][] {
  const found: [number, number][] = [];
  for (const pos of positions) {
    const last = found.at(-1);
    if (last?.[1] === pos) last[1] = pos + 1;
    else found.push([pos, pos + 1]);
  }
  return found;
}

// The words a changed block gained, marked by the kind of change on their line, and, in markup,
// those it lost in place before what follows them; in bars, where it lost them is marked alone.
function textDecorations(
  change: VersionChange,
  { display, doc }: { display: VersionChangeDisplay; doc: ProseMirrorNode },
  decorations: Decoration[],
) {
  const markup = display === 'markup';
  const edits = objectEdits(change, doc);
  for (const mark of listChangeLineMarks(change, doc)) {
    if (mark.from !== mark.to) {
      // In markup, an object marked whole is outlined in its change's color; a run of text is
      // marked as inserted.
      const attrs: DomAttributes = { [LINE_ATTR]: mark.kind };
      if (markup) attrs[CHANGE_ATTR] = mark.object ? mark.kind : 'insertion';
      if (markup && mark.object) attrs['data-diff-object'] = mark.kind;
      // An object is marked as a node: an inline decoration passes over an object with content.
      decorations.push(
        mark.object
          ? Decoration.node(mark.from, mark.to, attrs, OWN)
          : Decoration.inline(mark.from, mark.to, attrs, OWN),
      );
      if (markup && mark.previous !== undefined) decorations.push(...previousObject(mark));
      continue;
    }
    const { from, text } = mark;
    const withText = markup && !showsAsSuggestedDeletion(doc, from, text);
    const key = `del-${display}-${String(withText)}-${String(from)}-${text}`;
    if (withText) {
      const line = (element: HTMLElement) => element.setAttribute(LINE_ATTR, 'deletion');
      const { objects } = mark;
      decorations.push(
        ...deletedWords({ pos: from, texts: [text], key, own: true, mark: line, objects }),
      );
      continue;
    }
    decorations.push(
      Decoration.widget(
        from,
        (view) => {
          const element = view.dom.ownerDocument.createElement('span');
          element.setAttribute(LINE_ATTR, 'deletion');
          return element;
        },
        { ...OWN, side: -1, key },
      ),
    );
  }
  // In markup, a replaced run's deleted text shows too.
  if (markup) replacedText(change, { doc, edits }, decorations);
}
const line = (element: HTMLElement) => element.setAttribute(LINE_ATTR, 'deletion');

// What a changed object was, struck before it as a replaced word's text is: an equation's older
// text, or the older object drawn as the document draws it.
function previousObject({ from, previous }: ChangeLineMark): Decoration[] {
  if (isString(previous)) {
    const key = `del-object-${String(from)}-${previous}`;
    return deletedWords({ pos: from, texts: [previous], key, own: true, mark: line });
  }
  if (!previous) return [];
  const objects = [{ node: previous, note: null, number: null }];
  const key = `del-object-${String(from)}`;
  return deletedWords({ pos: from, texts: ['￼'], key, own: true, mark: line, objects });
}

// The text a block lost where it was replaced, in place before the run that replaced it; a run
// replaced inside an object shows as the object's change.
function replacedText(
  change: VersionChange,
  { doc, edits }: { doc: ProseMirrorNode; edits: ObjectEdits },
  decorations: Decoration[],
) {
  const objects = deletedObjects(change);
  let index = 0;
  const start = (change.parts[0]?.from ?? 0) + 1;
  change.segments.forEach((segment, at) => {
    if (segment.kind !== 'deleted') {
      index += segment.text.length;
      return;
    }
    const near = [change.segments[at - 1]?.kind, change.segments[at + 1]?.kind];
    if (!near.includes('inserted') || edits.deletedInside.has(at)) return;
    const pos = segmentAt(change, index, start);
    const text = segment.text;
    if (showsAsSuggestedDeletion(doc, pos, text)) return;
    decorations.push(
      ...deletedWords({
        pos,
        texts: [text],
        key: `del-${String(pos)}-${text}`,
        own: true,
        objects: objects.get(at),
      }),
    );
  });
}

// Marks the blocks before which, or after which, blocks were deleted; in markup, the deleted
// blocks show between blocks, each of its own kind, and the text of one with nowhere to show there
// inside those, first or last, so it is measured with them.
function deletionDecorations(changes: readonly VersionChange[], display: VersionChangeDisplay) {
  const asBlocks = display === 'markup';
  const shown = asBlocks ? changes.flatMap((change) => (change.shown ? [change.shown] : [])) : [];
  const decorations: Decoration[] = deletedBlockWidgets(shown);
  // The deleted blocks' texts by where they show, in order.
  const places = new Map<string, { at: number; after: boolean; texts: string[]; ids: string[] }>();
  for (const change of changes) {
    if (change.kind !== 'deletion' || !change.at || (asBlocks && change.shown)) continue;
    const { from, to, after } = change.at;
    const key = `${String(from)}-${String(after)}`;
    let place = places.get(key);
    if (!place) {
      place = { at: after ? to - 1 : from + 1, after, texts: [], ids: [] };
      places.set(key, place);
      decorations.push(
        Decoration.node(from, to, { 'data-diff-deletion': after ? 'after' : 'before' }),
      );
    }
    // A whole table's rows are each on lines of their own.
    place.texts.push(...change.text.split('\n'));
    place.ids.push(change.id ?? change.text);
  }
  if (display !== 'markup') return decorations;
  for (const { at, after, texts, ids } of places.values()) {
    const alone = after ? 'after' : 'before';
    decorations.push(...deletedWords({ pos: at, texts, key: `deleted-${ids.join(',')}`, alone }));
  }
  return decorations;
}

/**
 * The decorations of one block's own change: its parts marked with the change's kind and, for a
 * block whose text changed, its lines and words.
 */
export function blockChangeDecorations(
  change: VersionChange,
  { display = 'markup', doc }: { display?: VersionChangeDisplay; doc: ProseMirrorNode },
): Decoration[] {
  const decorations: Decoration[] = [];
  const objects = objectBlocks(change, doc);
  // A block whose text changed has a bar beside each line that changed, the others marked as
  // kept, or as formatted when its formatting changed too; a block without lines of text of its
  // own is marked whole.
  const worded =
    (change.segments.length > 0 || Boolean(change.changedObjects?.length)) && !objects.whole;
  const lines = change.kind === 'modification' && worded;
  const attrs: DomAttributes = { [CHANGE_ATTR]: change.kind };
  if (lines) attrs['data-diff-lines'] = change.formatChanged ? 'formatting' : 'kept';
  const object = objectMark(change, display);
  if (objects.whole) Object.assign(attrs, object);
  for (const part of change.parts) {
    decorations.push(Decoration.node(part.from, part.to, attrs, OWN));
  }
  for (const { from, to } of objects.holders) {
    decorations.push(Decoration.node(from, to, { [CHANGE_ATTR]: change.kind, ...object }, OWN));
  }
  // A moved block keeps its bar; the words its text gained and lost show as a modification's do.
  const movedWords = change.kind === 'move' && change.modified === true;
  if (lines || (movedWords && worded)) textDecorations(change, { display, doc }, decorations);
  return decorations;
}

// In markup an object is drawn in its change's color; as bars it takes its bar alone.
function objectMark(change: VersionChange, display: VersionChangeDisplay): Record<string, string> {
  return display === 'markup' ? { 'data-diff-object': change.kind } : {};
}

/**
 * How a change's block is marked as an object (DOCE-VERSIONS-2.1): whole, when it has no lines of
 * text of its own, such as a display equation or a rule; or through the figures whose captions are
 * its parts, when the figure is new or its picture changed.
 */
function objectBlocks(change: VersionChange, doc: ProseMirrorNode) {
  const holders: { from: number; to: number }[] = [];
  let whole = false;
  for (const { from, to } of change.parts) {
    if (to > doc.content.size) continue;
    const node = doc.nodeAt(from);
    if (node && isObjectBlock(node)) whole = true;
    const $part = doc.resolve(from);
    const holder = $part.parent;
    const pictured = change.kind === 'insertion' || change.structureChanged === true;
    if ($part.depth > 0 && pictured && isObjectBlock(holder)) {
      const at = $part.before();
      holders.push({ from: at, to: at + holder.nodeSize });
    }
  }
  return { whole, holders };
}

/** The decorations a set shows for the own change of the block in a span. */
export function shownBlockChange(decorations: DecorationSet, block: VersionSpan): Decoration[] {
  return decorations
    .find(block.from, block.to, (spec: { ownChange?: boolean }) => spec.ownChange === true)
    .filter((decoration) => decoration.from >= block.from && decoration.to <= block.to);
}

/** The decorations that show changes on a document. */
export function createVersionChangeDecorations(
  doc: ProseMirrorNode,
  changes: readonly VersionChange[],
  display: VersionChangeDisplay = 'markup',
): DecorationSet {
  const decorations = deletionDecorations(changes, display);
  for (const change of changes) {
    decorations.push(...blockChangeDecorations(change, { display, doc }));
  }
  return DecorationSet.create(doc, decorations);
}
