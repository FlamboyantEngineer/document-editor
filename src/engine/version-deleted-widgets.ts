// Deleted blocks drawn between the newer version's blocks, each of its own kind: a widget for each
// block, drawn as the document draws that block, struck as deleted text is (`data-diff-deleted-block`)
// and out of reach of editing. Each widget's spec holds its block (`deletedBlock`).

import { DOMSerializer, type Node as ProseMirrorNode } from 'prosemirror-model';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { isHtmlElement } from './html-elements.js';
import type { DeletedBlock } from './version-deleted-blocks.js';
import { isObjectBlock } from './version-objects.js';

/** The attribute that marks a deleted block drawn between blocks. */
const DELETED_BLOCK_ATTR = 'data-diff-deleted-block';

// Widgets at one position before anything else there, in the order they come.
const FIRST_SIDE = -1000;

// A block as the document draws it: through the view's own drawing of its kind when it is drawn by
// one and holds no editable content, such as a display equation, which is typeset; else as the
// schema writes it.
function drawnAsInView(node: ProseMirrorNode, view: EditorView): Node {
  const owner = view.dom.ownerDocument;
  if (node.type.spec.atom === true) {
    const drawn = view.someProp('nodeViews', (views) => views[node.type.name])?.(
      node,
      view,
      () => undefined,
      [],
      DecorationSet.empty,
    );
    if (drawn) return drawn.dom;
  }
  return DOMSerializer.fromSchema(node.type.schema).serializeNode(node, { document: owner });
}

function drawBlock(node: ProseMirrorNode, view: EditorView): HTMLElement {
  const owner = view.dom.ownerDocument;
  const drawn = drawnAsInView(node, view);
  // A block is drawn as an element; anything else is held by one.
  const element = isHtmlElement(drawn) ? drawn : owner.createElement('div');
  if (element !== drawn) element.append(drawn);
  element.setAttribute(DELETED_BLOCK_ATTR, 'true');
  element.setAttribute('contenteditable', 'false');
  // A block without lines of text of its own is marked whole (DOCE-VERSIONS-2.1).
  if (isObjectBlock(node)) {
    element.setAttribute('data-diff-change', 'deletion');
    element.setAttribute('data-diff-object', 'deletion');
  }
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
        Decoration.widget(pos, (view) => drawBlock(node, view), {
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
