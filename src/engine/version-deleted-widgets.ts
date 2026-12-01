// Deleted blocks drawn between the newer version's blocks, each of its own kind: a widget for each
// block, drawn as the document draws that block, struck as deleted text is (`data-diff-deleted-block`)
// and out of reach of editing. Each widget's spec holds its block (`deletedBlock`).

import { DOMSerializer, type Node as ProseMirrorNode } from 'prosemirror-model';
import { Decoration } from 'prosemirror-view';
import type { DeletedBlock } from './version-deleted-blocks.js';

/** The attribute that marks a deleted block drawn between blocks. */
const DELETED_BLOCK_ATTR = 'data-diff-deleted-block';

// Widgets at one position before anything else there, in the order they come.
const FIRST_SIDE = -1000;

function drawBlock(node: ProseMirrorNode, owner: Document): HTMLElement {
  const drawn = DOMSerializer.fromSchema(node.type.schema).serializeNode(node, { document: owner });
  // A block is drawn as an element; anything else is held by one.
  const element = drawn.nodeType === 1 ? (drawn as HTMLElement) : owner.createElement('div');
  if (element !== drawn) element.append(drawn);
  element.setAttribute(DELETED_BLOCK_ATTR, 'true');
  element.setAttribute('contenteditable', 'false');
  return element;
}

/** The widgets that draw deleted blocks between the newer version's blocks, each once. */
export function deletedBlockWidgets(shown: readonly DeletedBlock[]): Decoration[] {
  const widgets: Decoration[] = [];
  const drawn = new Set<DeletedBlock['content']>();
  for (const { pos, content } of shown) {
    if (drawn.has(content)) continue;
    drawn.add(content);
    content.forEach((node) => {
      const side = FIRST_SIDE + widgets.length;
      const key = `deleted-block-${String(side)}-${node.textContent}`;
      widgets.push(
        Decoration.widget(pos, (view) => drawBlock(node, view.dom.ownerDocument), {
          side,
          key,
          deletedBlock: node,
          ignoreSelection: true,
          marks: [],
        }),
      );
    });
  }
  return widgets;
}
