// A typed paragraph laid out once (DOCE-PAGINATION-11.16), and every text block holding text
// alone kept by node (11.17): the pages draw a typed paragraph from their own copy of it and the
// typing probe and the next layout measure the source's, two nodes with the same content; and
// measuring a long list or table again after a keystroke takes each paragraph it did not change
// as it was laid out.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { sourceCode } from '../layout-engine/blocks/linked-code.js';
import { suggestionKey, type SuggestionMarkup } from '../layout-engine/hidden-suggestions.js';
import { insertedKey } from '../layout-engine/inserted-text.js';
import { paragraphPlacementKey } from '../layout-engine/numbers.js';
import type { TextBlockLayout, TextBlockPlace, TextLayout } from '../layout-engine/text-layout.js';
import { gutterDigits } from '../model/pagination/code-lines.js';

// A linked excerpt's text block can equal an editable block but draws no trailing caret row.
// Its gutter width also comes from the original excerpt, even after a page split.
function sameText(a: ProseMirrorNode, b: ProseMirrorNode): boolean {
  if (!a.eq(b)) return false;
  if (a.type.name !== 'code_block') return true;
  const left = sourceCode(a);
  const right = sourceCode(b);
  if (left === a || right === b) return left === a && right === b;
  return gutterDigits(left) === gutterDigits(right);
}

// What a plain text block's lines depend on beside its content, as a key: null for a block holding
// anything but text, or laid out with a label, a footnote number, variables, an alignment or the
// part that continues it, whose lines read more than the block.
function twinKey(
  node: ProseMirrorNode,
  place: TextBlockPlace,
  markup: (() => SuggestionMarkup) | undefined,
): string | null {
  const { label, footnoteNumber, variables, inRegion, align, next, number } = place;
  const more = [label, footnoteNumber, variables, inRegion, align, next];
  if (more.some((value) => value !== undefined)) return null;
  let text = true;
  node.forEach((child) => (text &&= child.isText));
  if (!text) return null;
  return `${String(place.width)}|${place.scope ?? ''}|${place.prefix ?? ''}|${paragraphPlacementKey(number)}|${insertedKey(place.inserted)}|${suggestionKey(node, markup)}`;
}

/** A text layout that lays out a block again only when it differs from the ones before, and its reset. */
interface SharedTwins {
  readonly text: TextLayout;
  forget(): void;
}

/**
 * The text layout giving a plain text block the lines laid out for it before in the same place, kept
 * by node (DOCE-PAGINATION-11.17), or else the lines laid out last for an equal block there
 * (DOCE-PAGINATION-11.16).
 */
export function sharingTwins(
  text: TextLayout,
  markup: (() => SuggestionMarkup) | undefined,
): SharedTwins {
  let last: { key: string; node: ProseMirrorNode; laid: TextBlockLayout } | null = null;
  let byNode = new WeakMap<ProseMirrorNode, { key: string; laid: TextBlockLayout }>();
  const layoutText: TextLayout['layoutText'] = (node, place) => {
    const key = twinKey(node, place, markup);
    if (key === null) return text.layoutText(node, place);
    const kept = byNode.get(node);
    if (kept?.key === key) return kept.laid;
    if (last?.key === key && sameText(last.node, node)) return last.laid;
    const laid = text.layoutText(node, place);
    last = { key, node, laid };
    byNode.set(node, { key, laid });
    return laid;
  };
  return {
    text: { ...text, layoutText },
    forget() {
      last = null;
      byNode = new WeakMap();
    },
  };
}
