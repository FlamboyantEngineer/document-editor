// A drawing of the pages' blocks with the marks the pages' view draws on the blocks whose margins
// meet an edge the layout lays out without them (`data-edge`, DOCE-PAGINATION-2.2), so a static
// drawing of the pages keeps the same margins.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EDGE_ATTRIBUTE, edgeBlocks } from '../pagination/block-edges.js';
import { isPrintElement, type NodeDrawing } from './print-tree.js';

/** A drawing that marks the document's blocks at their edges besides what it draws. */
export function withEdges(doc: ProseMirrorNode, drawing: NodeDrawing): NodeDrawing {
  const edges = new Map(edgeBlocks(doc).map((block) => [block.pos, block.edges]));
  return {
    ...drawing,
    draw(node, drawn, pos) {
      const own = drawing.draw(node, drawn, pos);
      const edge = edges.get(pos);
      const element = edge ? own.find(isPrintElement) : undefined;
      if (edge && element) element.attrs.set(EDGE_ATTRIBUTE, edge);
      return own;
    },
  };
}
