// Whole objects while suggesting: a figure, table or layout section a deletion covers is suggested
// for deletion as one block, named the writer's by the deletion marks on its text.

import type { Node as ProseMirrorNode } from 'prosemirror-model';

/** Whether a block can be suggested whole, as it has the suggestion attributes. */
export const hasKindAttrs = (node: ProseMirrorNode) =>
  Object.hasOwn(node.type.spec.attrs ?? {}, 'suggestionSplitKind');

// The blocks a range covers whole that a suggestion deletes as blocks, outermost first: a figure, a
// table or a layout section, which a reader accepts or rejects whole rather than leaving it empty.
export function wholeBlocks(doc: ProseMirrorNode, [from, to]: readonly [number, number]) {
  const blocks: { node: ProseMirrorNode; pos: number }[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock || !hasKindAttrs(node)) return true;
    if (pos < from || pos + node.nodeSize > to) return true;
    blocks.push({ node, pos });
    return false;
  });
  return blocks;
}

// Whether a text takes the writer's deletion mark: it is neither the writer's own suggested
// insertion, which goes outright, nor already suggested for deletion.
const takesWritersMark = (node: ProseMirrorNode, author: string | null) =>
  node.isText &&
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
  const role = $from.node(shared).type.spec.tableRole;
  if (role === 'row' || role === 'table') return true;
  for (const edge of [$from, doc.resolve(to)]) {
    for (let depth = edge.depth; depth > shared; depth--) {
      if (edge.node(depth).type.spec.tableRole === 'table') return true;
    }
  }
  return false;
}

/**
 * Whether a deletion of a range cannot be suggested: it covers a whole figure, table or layout
 * section, not the writer's own suggested block, and no text in the range takes the writer's
 * deletion mark, which names the suggestion the block joins as theirs (DOCE-SUGGESTIONS-1.4).
 */
export function cannotSuggestDeleting(
  doc: ProseMirrorNode,
  [from, to]: readonly [number, number],
  author: string | null,
): boolean {
  if (cutsTable(doc, from, to)) return true;
  let block = false;
  let named = false;
  doc.nodesBetween(from, to, (node, pos) => {
    const whole = pos >= from && pos + node.nodeSize <= to;
    if (whole && !node.isTextblock && hasKindAttrs(node)) {
      // The writer's own block goes outright, its text with it.
      if (isOwnBlock(node, author)) return false;
      if (!node.attrs.suggestionSplitKind) block = true;
    }
    if (takesWritersMark(node, author)) named = true;
    return true;
  });
  return block && !named;
}
