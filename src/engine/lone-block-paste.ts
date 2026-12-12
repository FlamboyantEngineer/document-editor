// A paste into a caption, a figure's, a table's or a code block's: nothing but the caption may
// stand in its place, so pasted paragraphs cannot split it, and fitting them in would leave part
// of the caption and of the paste out. The paste lands as one run of text instead, its blocks
// joined by spaces (DOCE-EDITING-5.7).

import { Fragment, type Node as ProseMirrorNode, type NodeType, Slice } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { isCaptionNode } from '../model/schema/caption-content.js';

type OmitInline = (node: ProseMirrorNode) => boolean;

// Captions and footnote entries both take one run. Preserve the inline formatting and
// replace authored line breaks with spaces so words on separate lines stay separate.
function inlineRuns(fragment: Fragment, block: NodeType, omit?: OmitInline): ProseMirrorNode[][] {
  const runs: ProseMirrorNode[][] = [[]];
  fragment.forEach((node) => {
    if (!node.isInline) {
      runs.push(...inlineRuns(node.content, block, omit), []);
      return;
    }
    if (omit?.(node) || !block.contentMatch.matchType(node.type)) return;
    const marks = block.allowedMarks(node.marks);
    const inline =
      node.type.name === 'hard_break' ? block.schema.text(' ', marks) : node.mark(marks);
    runs.at(-1)?.push(inline);
  });
  return runs.filter((run) => run.length > 0);
}

/** Fit inline content into one open text block without inheriting marks at the caret. */
export function singleLinePaste(slice: Slice, block: NodeType, omit?: OmitInline): Slice {
  const space = block.schema.text(' ');
  const runs = inlineRuns(slice.content, block, omit);
  const text = runs.flatMap((run, index) => (index > 0 ? [space, ...run] : run));
  return new Slice(Fragment.from(block.create(null, text)), 1, 1);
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
  let needsFlattening = false;
  let flow = true;
  content.descendants((node) => {
    if (!node.isBlock) {
      needsFlattening ||= node.type.name === 'hard_break';
      return false;
    }
    needsFlattening = true;
    flow &&= node.isTextblock || FLOW_TYPES.has(node.type.name);
    return flow && !node.isTextblock;
  });
  return needsFlattening && flow;
}

/**
 * A paste filter: a slice of text blocks, lists and quotes pasted into a caption, as one run of
 * text whose blocks a space joins; any other slice as it is.
 */
export function flattenLoneBlockPaste(slice: Slice, state: EditorState): Slice {
  const { $from } = state.selection;
  if (!isCaptionNode($from.parent) || !isTextFlow(slice.content)) return slice;
  return singleLinePaste(slice, $from.parent.type);
}
