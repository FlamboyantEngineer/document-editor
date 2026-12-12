// Where pasted or dropped images go once they are uploaded: the selection they were pasted or
// dropped at, followed through whatever changed the document while they uploaded, so a writer who
// writes on elsewhere, or another writer's change, does not move them. A new document without the transaction history
// can still identify the original paragraph by its unique element id.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import {
  type Command,
  EditorState,
  NodeSelection,
  type Selection,
  TextSelection,
} from 'prosemirror-state';
import { Mapping, StepMap } from 'prosemirror-transform';
import type { EditorView } from 'prosemirror-view';
import { findNewBlockRange } from '../../engine/block-place.js';
import { pasteKey } from '../../engine/paste-bookmarks.js';
import { createFigure } from '../../model/schema/caption-content.js';
import type { ImageSize } from '../../model/schema/image-size.js';
import { isString } from '../../utils/value-guards.js';
import { newFigureBox } from './figure-size.js';

/** A selection, and the document it was made in. */
export interface PastePlace {
  readonly doc: ProseMirrorNode;
  readonly selection: Selection;
  readonly bookmark?: symbol | undefined;
}

// What changed between two documents, as the one range that differs: positions before it stay,
// those after it move by what it gained or lost, and those inside it go to its end. It is exact
// while the changes lie on one side of a position.
function changeBetween(before: ProseMirrorNode, after: ProseMirrorNode): Mapping {
  const start = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (start === null || !end) return new Mapping();
  // Where the content around a change repeats, the ends found pass its start.
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  return new Mapping([new StepMap([start, end.a + overlap - start, end.b + overlap - start])]);
}

// Without ids or transaction history, recover only a change within the original block.
function recoverLocal(place: PastePlace, state: EditorState) {
  const { selection } = place;
  const { $from } = selection;
  if (!$from.parent.isTextblock) return null;
  const start = place.doc.content.findDiffStart(state.doc.content);
  const end = place.doc.content.findDiffEnd(state.doc.content);
  if (start !== null && start < $from.start()) return null;
  if (end && end.a > $from.end()) return null;
  const moved = selection.map(state.doc, changeBetween(place.doc, state.doc));
  return moved.$from.parent.type === $from.parent.type ? moved : null;
}

function matchingPositions(doc: ProseMirrorNode, node: ProseMirrorNode, id: string | null) {
  const found: number[] = [];
  doc.descendants((each, pos) => {
    if (id ? each.attrs.dataId === id : each === node) found.push(pos);
    return true;
  });
  return found;
}

// Resolve an upload across a host state replacement or a paragraph move. If the block
// changed, only its local text difference can move the offset within that block.
function byIdentity(place: PastePlace, state: EditorState, mapped: Selection | null | undefined) {
  const { selection } = place;
  const { $from } = selection;
  const node = selection instanceof NodeSelection ? selection.node : $from.parent;
  const id: unknown = node.attrs.dataId;
  const identified = isString(id) && id.length > 0;
  if (!identified && mapped !== undefined) return mapped;
  const found = matchingPositions(state.doc, node, identified ? id : null);
  const [pos] = found;
  if (found.length > 1) return null;
  if (pos === undefined) {
    if (identified) return null;
    return recoverLocal(place, state);
  }
  if (selection instanceof NodeSelection) return NodeSelection.create(state.doc, pos);
  const current = state.doc.nodeAt(pos);
  if (!current?.isTextblock) return null;
  if (mapped && mapped.$from.start() === pos + 1) return mapped;
  if (!$from.sameParent(selection.$to)) return null;
  const text = changeBetween(node, current);
  const from = pos + 1 + text.map($from.parentOffset);
  const to = pos + 1 + text.map(selection.$to.parentOffset);
  return TextSelection.create(state.doc, from, to);
}

function placeIn(place: PastePlace, state: EditorState): Selection | null {
  const mapped = place.bookmark ? pasteKey.getState(state)?.get(place.bookmark) : undefined;
  if (place.doc === state.doc) return place.selection;
  return byIdentity(place, state, mapped);
}

/**
 * Runs an inserting command at a place, in one change, and returns the place it leaves, so the
 * next insertion follows it. A writer who has done nothing since has what was inserted selected,
 * as when they insert it themselves; one who has written or moved on keeps their selection, or
 * their next key would replace it.
 */
export function insertAt(
  view: EditorView,
  place: PastePlace,
  commandAt: (selection: Selection) => Command,
): PastePlace | null {
  const { state } = view;
  const selection = placeIn(place, state);
  if (!selection) return null;
  const isUntouched = state.doc === place.doc && state.selection.eq(selection);
  let left: PastePlace = { doc: state.doc, selection };
  // The command reads the document and the selection alone, so it runs on a state of just those
  // with the place as its selection; the view's own state then takes the change it made.
  commandAt(selection)(EditorState.create({ doc: state.doc, selection }), (tr) => {
    left = { doc: tr.doc, selection: tr.selection };
    view.dispatch(isUntouched ? tr : tr.setSelection(state.selection.map(tr.doc, tr.mapping)));
  });
  return left;
}

interface UploadedFigure {
  readonly fileAssetId: string;
  readonly snapshotId: string;
  readonly alt: string;
  readonly natural: ImageSize;
}

/**
 * Insert the whole paste at its resolved place. Assigning element ids may recreate a figure,
 * and a controlled view may still show the old state until the next render. Neither can move
 * a later image when all images share one insertion.
 */
export function insertFiguresAt(
  view: EditorView,
  place: PastePlace,
  images: readonly UploadedFigure[],
): PastePlace | null {
  return insertAt(view, place, (selection) => (state, dispatch) => {
    const range = findNewBlockRange(state);
    if (!range || !images.length) return false;
    const figures: ProseMirrorNode[] = [];
    let last = range.from;
    for (const { natural, ...source } of images) {
      const size = newFigureBox(view, selection.from, natural);
      const figure = createFigure(state.schema, { ...source, ...size });
      if (!figure) return false;
      last += figures.at(-1)?.nodeSize ?? 0;
      figures.push(figure);
    }
    const tr = state.tr.replaceWith(range.from, range.to, figures);
    dispatch?.(tr.setSelection(NodeSelection.create(tr.doc, last)).scrollIntoView());
    return true;
  });
}
