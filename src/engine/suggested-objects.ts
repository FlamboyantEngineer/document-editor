// Whole objects while suggesting: a figure, table or layout section a deletion covers is suggested
// for deletion as one block, named the writer's by the deletion marks on its text.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { holdsHostContent } from './host-content.js';

/** Whether a block can be suggested whole, as it has the suggestion attributes. */
export const hasKindAttrs = (node: ProseMirrorNode) =>
  Object.hasOwn(node.type.spec.attrs ?? {}, 'suggestionSplitKind');

/**
 * Whether a block is suggested whole, never through marks on its text: a figure, a table, a code
 * block or a layout section, and an equation block, whose text takes no suggestion marks.
 */
export const isWholeBlock = (node: ProseMirrorNode): boolean =>
  hasKindAttrs(node) && (!node.isTextblock || !takesSuggestionMarks(node));

// Whether a block's text takes suggestion marks, unlike an equation's or code's.
function takesSuggestionMarks(block: ProseMirrorNode): boolean {
  const { deletion } = block.type.schema.marks;
  return Boolean(deletion && block.type.allowsMarkType(deletion));
}

/**
 * Whether a position lies in text that takes no suggestion marks: an equation's source or a
 * variable's. Typing or deleting there cannot be suggested (DOCE-SUGGESTIONS-1.5).
 */
export function inUnmarkedText(doc: ProseMirrorNode, pos: number): boolean {
  const { parent } = doc.resolve(pos);
  return parent.inlineContent && !takesSuggestionMarks(parent);
}

// The blocks a range covers whole that a suggestion deletes as blocks, outermost first: a figure, a
// table, a code block, an equation or a layout section, which a reader accepts or rejects whole
// rather than leaving it empty.
export function wholeBlocks(doc: ProseMirrorNode, [from, to]: readonly [number, number]) {
  const blocks: { node: ProseMirrorNode; pos: number }[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!isWholeBlock(node)) return true;
    if (pos < from || pos + node.nodeSize > to) return true;
    blocks.push({ node, pos });
    return false;
  });
  return blocks;
}

// Whether a text takes the writer's deletion mark: its block takes suggestion marks, unlike an
// equation's or code's, and it is neither the writer's own suggested insertion, which goes
// outright, nor already suggested for deletion.
const takesWritersMark = (
  node: ProseMirrorNode,
  parent: ProseMirrorNode | null,
  author: string | null,
) =>
  node.isText &&
  Boolean(parent && takesSuggestionMarks(parent)) &&
  !node.marks.some(
    (mark) =>
      mark.type.name === 'deletion' ||
      (mark.type.name === 'insertion' && mark.attrs.dataAuthor === author),
  );

const isOwnBlock = (node: ProseMirrorNode, author: string | null) =>
  node.attrs.suggestionSplitKind === 'insertion' && node.attrs.dataAuthor === author;

// A range can remove a whole table as a block, or text within one cell. Crossing a table
// boundary or removing rows/cells from inside it changes the grid, which text marks cannot record.
function cutsTable(doc: ProseMirrorNode, from: number, to: number): boolean {
  const $from = doc.resolve(from);
  const shared = $from.sharedDepth(to);
  const role: unknown = $from.node(shared).type.spec.tableRole;
  if (role === 'row' || role === 'table') return true;
  for (const edge of [$from, doc.resolve(to)]) {
    for (let depth = edge.depth; depth > shared; depth--) {
      if (edge.node(depth).type.spec.tableRole === 'table') return true;
    }
  }
  return false;
}

// Whether text takes a deletion mark where it is.
const marksDeletion = (node: ProseMirrorNode, parent: ProseMirrorNode | null) => {
  const { deletion } = node.type.schema.marks;
  return node.isText && Boolean(deletion && parent?.type.allowsMarkType(deletion));
};

/**
 * Whether a deletion of a range cannot be suggested: it covers a whole figure, table or layout
 * section, not the writer's own suggested block, and no text in the range takes the writer's
 * deletion mark, which names the suggestion the block joins as theirs (DOCE-SUGGESTIONS-1.4); or
 * it covers a whole block no suggestion records, as a list of contents or a script block, and no
 * text the deletion can mark, a script's output aside, so the suggestion would change nothing.
 */
export function cannotSuggestDeleting(
  doc: ProseMirrorNode,
  [from, to]: readonly [number, number],
  author: string | null,
): boolean {
  if (cutsTable(doc, from, to)) return true;
  let block = false;
  let named = false;
  let unrecorded = false;
  let marked = false;
  doc.nodesBetween(from, to, (node, pos, parent) => {
    const whole = pos >= from && pos + node.nodeSize <= to;
    if (whole && isWholeBlock(node)) {
      // The writer's own block goes outright, its text with it.
      if (isOwnBlock(node, author)) return false;
      if (!node.attrs.suggestionSplitKind) block = true;
    }
    const unrecordable = node.isBlock && !node.isTextblock && !hasKindAttrs(node);
    unrecorded ||= whole && unrecordable;
    // A script's output takes no writer's marks: its plugin drops a change that marks it.
    if (unrecordable && holdsHostContent(node)) return false;
    marked ||= marksDeletion(node, parent);
    if (takesWritersMark(node, parent, author)) named = true;
    return true;
  });
  return (block && !named) || (unrecorded && !marked);
}
