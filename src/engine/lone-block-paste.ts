// A paste into a caption, a figure's, a table's or a code block's: nothing but the caption may
// stand in its place, so pasted paragraphs cannot split it, and fitting them in would leave part
// of the caption and of the paste out. The paste lands as one run of text instead, its blocks
// joined by spaces (DOCE-EDITING-5.7).

import { Fragment, type Node as ProseMirrorNode, type NodeType, Slice } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { isCaptionNode } from '../model/schema/caption-content.js';

// The inline nodes of a fragment, in runs, one for each text block, with the marks and nodes the
// block type takes.
function inlineRuns(fragment: Fragment, block: NodeType): ProseMirrorNode[][] {
  const runs: ProseMirrorNode[][] = [[]];
  fragment.forEach((node) => {
    if (node.isInline) {
      if (!block.contentMatch.matchType(node.type)) return;
      runs.at(-1)?.push(node.mark(node.marks.filter((mark) => block.allowsMarkType(mark.type))));
    } else if (node.isTextblock) runs.push(inlineRuns(node.content, block).flat(), []);
    else runs.push(...inlineRuns(node.content, block), []);
  });
  return runs.filter((run) => run.length > 0);
}

// The blocks that only hold text blocks and one another, as lists and quotes: pasted into a
// caption they give their text. A table, a figure or an embed pasted there keeps what it is.
const FLOW_TYPES: ReadonlySet<string> = new Set([
  'bullet_list',
  'ordered_list',
  'list_item',
  'blockquote',
]);

// Whether a slice's content holds blocks, all of them text blocks or blocks holding only those.
function isTextFlow(content: Fragment): boolean {
  let blocks = false;
  let flow = true;
  content.descendants((node) => {
    if (!node.isBlock) return false;
    blocks = true;
    flow &&= node.isTextblock || FLOW_TYPES.has(node.type.name);
    return flow && !node.isTextblock;
  });
  return blocks && flow;
}

/**
 * A paste filter: a slice of text blocks, lists and quotes pasted into a caption, as one run of
 * text whose blocks a space joins; any other slice as it is.
 */
export function flattenLoneBlockPaste(slice: Slice, state: EditorState): Slice {
  const { $from } = state.selection;
  if (!isCaptionNode($from.parent)) return slice;
  if (slice.content.firstChild?.isInline && slice.content.childCount === 1) return slice;
  if (!isTextFlow(slice.content)) return slice;
  const space = state.schema.text(' ');
  const block = $from.parent.type;
  const runs = inlineRuns(slice.content, block);
  const text = runs.flatMap((run, index) => (index > 0 ? [space, ...run] : run));
  // Open on both sides, as text copied from inside a block is, so it joins the block's text.
  return new Slice(Fragment.from(block.create(null, text)), 1, 1);
}
