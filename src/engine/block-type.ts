// Changing a text block's type keeps the block's identity: its identity attributes (its element
// id, its author, the parts it is split into and the host's own), so references, anchors and
// authorship stay with the content. Its look (level, custom style) is the new type's, as the type
// chosen says.

import { setBlockType } from 'prosemirror-commands';
import type { Attrs, Node, NodeType } from 'prosemirror-model';
import type { Command, EditorState } from 'prosemirror-state';
import { pickIdentityAttrs } from '../model/schema/element-attributes.js';
import { holdsHostContent } from './host-content.js';

// The text blocks a text style applies to.
const STYLED = new Set(['paragraph', 'heading']);

// The attributes a block takes in `type`: its identity's, and `attrs`.
const styledAttrs = (node: Node, type: NodeType, attrs: Attrs): Attrs => ({
  ...pickIdentityAttrs(node.type, node.attrs),
  ...attrs,
});

// The positions of the paragraphs and headings the selection covers that the style changes: those
// whose container takes a block of `type` in their place, as a list item's first block or a
// footnote's text does not take a heading, outside the host's content, and not of it already.
function styledBlocks(state: EditorState, type: NodeType, attrs: Attrs): number[] {
  const blocks: number[] = [];
  // The block as the style would make it, every attribute it does not set at its default.
  const styled = (node: Node) =>
    node.hasMarkup(type, type.create(styledAttrs(node, type, attrs)).attrs, node.marks);
  for (const { $from, $to } of state.selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      // A script's or template block's output is the host's: no style changes it.
      if (!node.isTextblock) return !holdsHostContent(node);
      const $block = state.doc.resolve(pos);
      const index = $block.index();
      const takes = $block.parent.canReplaceWith(index, index + 1, type);
      if (STYLED.has(node.type.name) && takes && !styled(node)) blocks.push(pos);
      return false;
    });
  }
  return blocks;
}

/**
 * Makes the selected paragraphs and headings blocks of `type` with `attrs`, each keeping its
 * identity; a code block, a caption or any other text block in the selection keeps its type.
 */
export function setTextblockType(type: NodeType, attrs: Attrs = {}): Command {
  return (state, dispatch) => {
    if (!setBlockType(type, attrs)(state)) return false;
    const blocks = styledBlocks(state, type, attrs);
    if (blocks.length === 0) return false;
    if (dispatch) {
      const tr = state.tr;
      // Last block first, so the blocks before it keep their positions and none is mapped.
      for (const pos of blocks.reverse()) {
        tr.setBlockType(pos + 1, pos + 1, type, (node) => styledAttrs(node, type, attrs));
      }
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}
