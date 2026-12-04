// A text atom's text as the stylesheet draws it, whole and with its white space collapsed
// (`white-space: nowrap`, DOCE-PAGINATION-9.5). Pretext lays an unbreakable item out collapsed too,
// but trims a space at either end, which the page keeps: each such space is added as width, the
// one at its end hanging at a line's end, as the page's does.

import type { RichInlineItem } from '@chenglou/pretext/rich-inline';
import { textWidth } from './metrics.js';

/** An unbreakable text item as the page draws it, with its white space collapsed. */
export function wholeText(
  item: RichInlineItem,
  widthOfText = textWidth,
): RichInlineItem | { readonly width: number } {
  const collapsed = item.text.replaceAll(/[ \t\n\r\f]+/gu, ' ');
  if (!collapsed) return { width: 0 };
  const leading = collapsed.startsWith(' ');
  const trailing = collapsed.endsWith(' ');
  if (!leading && !trailing) return collapsed === item.text ? item : { ...item, text: collapsed };
  const space = widthOfText(' ', item.font);
  if (collapsed === ' ') return { width: space };
  const end = trailing ? space : 0;
  // Pretext trims the spaces when it fits the item. Keep them in its text as well, so the
  // reserved box drawn around a fallback glyph has the same width as the atom.
  return {
    ...item,
    text: collapsed,
    extraWidth: (item.extraWidth ?? 0) + (leading ? space : 0) + end,
    extraWidthEnd: (item.extraWidthEnd ?? 0) + end,
  };
}
