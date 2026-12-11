// The node that holds a table or a code block after its caption, as a range a deletion that starts
// inside the caption and covers the object takes whole (DOCE-EDITING-2.10): deleting the object
// alone would leave a holder without it, which another rule then takes whole, with the text typed
// into it.

import type { ResolvedPos } from 'prosemirror-model';
import { CAPTION_HOLDER_TYPES, isCaptionNode } from '../model/schema/caption-content.js';

/**
 * Where the node around a table's or a code block's caption starts and ends, for a position inside
 * that caption; null anywhere else.
 */
export function captionHolderAt(
  $pos: ResolvedPos,
): { readonly from: number; readonly to: number } | null {
  if ($pos.depth < 2 || !isCaptionNode($pos.parent)) return null;
  if (!CAPTION_HOLDER_TYPES.has($pos.node(-1).type.name)) return null;
  return { from: $pos.before(-1), to: $pos.after(-1) };
}
