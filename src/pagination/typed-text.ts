// Whether a document differs from the one before it only in the text of one text block, as a typed
// letter, a deleted word or a mark makes it: no number the engine lays blocks out with is counted
// from text, so the numbers counted for the document before hold for it (DOCE-PAGINATION-11.14).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { hasParagraphNumberingContent } from '../model/numbering/paragraph-numbering.js';
import { diffFragments } from '../utils/fragment-diff.js';

// Whether a text block holds only text from `from` to `to`, offsets in its content: an inline
// atom there, such as a footnote marker, numbers something.
function holdsOnlyText(block: ProseMirrorNode, from: number, to: number): boolean {
  let only = true;
  if (to > from)
    block.nodesBetween(from, to, (node) => {
      only &&= node.isText;
      return false;
    });
  return only;
}

// The number maps use node identity. Even a copy equal to the node it replaces needs a new
// mapping, so every sibling outside the typed path must be the very same node.
function changedChild(before: ProseMirrorNode, after: ProseMirrorNode): number {
  if (before.childCount !== after.childCount) return -1;
  let changed = -1;
  for (let index = 0; index < before.childCount; index += 1) {
    if (before.child(index) === after.child(index)) continue;
    if (changed >= 0) return -1;
    changed = index;
  }
  return changed;
}

/**
 * The nodes of the document after an edit, from the document down to the one text block it typed
 * in, each by the node it replaced in the document before; null when the two differ otherwise, so
 * the document is numbered again. A paragraph that comes to hold text or stops holding it takes or
 * loses its number (DOCE-NUMBERING-3.3), so it is numbered again too.
 */
export function typedTextPath(
  before: ProseMirrorNode,
  after: ProseMirrorNode,
): ReadonlyMap<ProseMirrorNode, ProseMirrorNode> | null {
  const path = new Map<ProseMirrorNode, ProseMirrorNode>();
  let block = before;
  let typed = after;
  for (;;) {
    if (!block.sameMarkup(typed)) return null;
    path.set(typed, block);
    if (block.isTextblock) break;
    const index = changedChild(block, typed);
    if (index < 0) return null;
    block = block.child(index);
    typed = typed.child(index);
  }
  const diff = diffFragments(block.content, typed.content);
  if (!diff) return null;
  if (!holdsOnlyText(block, diff.start, diff.endA)) return null;
  if (!holdsOnlyText(typed, diff.start, diff.endB)) return null;
  if (
    block.type.name === 'paragraph' &&
    hasParagraphNumberingContent(block) !== hasParagraphNumberingContent(typed)
  )
    return null;
  return path;
}
