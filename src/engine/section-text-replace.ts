// Apply the edge edits in their respective page bodies. ProseMirror fits the surviving nested
// list items, table cells, marks and pasted blocks with a body as its root, so no step can join
// two sections. Only the local steps are moved back into the actual transaction.
import { Fragment, type Node, type Slice } from 'prosemirror-model';
import {
  EditorState,
  Selection,
  type SelectionRange,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import { StepMap, Transform } from 'prosemirror-transform';
import { findRegionAt, getRegionKind } from '../model/index.js';
import { finishBodyReplacement } from './body-atom-caret.js';
import { recordBodyReplacement, replaceBodyRange } from './body-replacement.js';
import { captionHolderAt } from './caption-holder-range.js';

function applyLocal(tr: Transaction, local: Transform, offset: number) {
  const map = StepMap.offset(offset);
  for (const step of local.steps) {
    const shifted = step.map(map);
    if (shifted) tr.step(shifted);
  }
}

function clearRegion(tr: Transaction, range: SelectionRange) {
  const { $from, $to } = range;
  if (getRegionKind($from.parent) !== 'content') {
    tr.delete($from.pos, $to.pos);
    return;
  }
  const empty = Fragment.from(tr.doc.type.schema.node('paragraph'));
  replaceBodyRange(tr, range, { blocks: empty, keepParagraph: true });
}

function eraseEdge(body: Node, from: number, to: number) {
  const $from = body.resolve(from);
  const $to = body.resolve(to);
  // If only wrapper tokens stand beyond the selected text, retaining them keeps the change
  // trackable as an inline edit and leaves the paragraph's existing identity intact.
  const begin =
    from === 0 && $to.parent.inlineContent && $to.start() === $to.depth ? $to.start() : from;
  const end =
    to === body.content.size &&
    $from.parent.inlineContent &&
    body.content.size - $from.end() === $from.depth
      ? $from.end()
      : to;
  const local = new Transform(body).delete(begin, end);
  if (!local.doc.childCount) local.insert(0, body.type.schema.node('paragraph'));
  return local;
}

/** Replaces intersected body portions in a single transaction, retaining the selected endpoints' sections. */
export function replaceSectionText(
  tr: Transaction,
  ranges: readonly SelectionRange[],
  slice: Slice,
): void {
  const first = ranges[0];
  const last = ranges.at(-1);
  if (!first || !last) return;
  const start = findRegionAt(first.$from);
  const finish = findRegionAt(last.$to);
  if (!start || !finish) return;
  const startingSteps = tr.steps.length;
  // The last body can retain part of a paragraph, a list or a table and all following blocks.
  const end = finish.pos + 1;
  applyLocal(tr, eraseEdge(finish.node, 0, last.$to.pos - end), end);
  for (let i = ranges.length - 2; i > 0; i--) {
    const range = ranges[i];
    if (range) clearRegion(tr, range);
  }
  const at = start.pos + 1;
  // A caption the selection starts in goes whole with its object (DOCE-EDITING-2.10), and what
  // replaces the selection goes in a paragraph where they stood.
  const holder = captionHolderAt(first.$from);
  const from = (holder ? holder.from : first.$from.pos) - at;
  const prefix = eraseEdge(start.node, from, start.node.content.size);
  const placed = holder && slice.size > 0;
  // A body left empty holds a paragraph already.
  if (placed && from > 0) prefix.insert(from, tr.doc.type.schema.node('paragraph'));
  applyLocal(tr, prefix, at);
  const caret = placed
    ? TextSelection.create(prefix.doc, from + 1)
    : Selection.near(prefix.doc.resolve(prefix.mapping.map(from, -1)), -1);
  const paste = EditorState.create({ doc: prefix.doc, selection: caret }).tr;
  if (slice.size) paste.replaceSelection(slice);
  applyLocal(tr, paste, at);
  finishBodyReplacement(tr, paste.selection.map(tr.doc, StepMap.offset(at)), slice);
  recordBodyReplacement(tr, slice, startingSteps);
}
