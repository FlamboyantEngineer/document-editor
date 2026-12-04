// A text node as Pretext rich inline items: one item in its marks' font, cut where a citation's
// identifier or inserted text starts and ends (DOCE-PAGINATION-9.3, DOCE-REFERENCES-1.13).

import type { RichInlineItem } from '@chenglou/pretext/rich-inline';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { markedItem } from './code-boxes.js';
import { type BlockTypography, fontString, markedFont } from './typography.js';

function textItem(child: ProseMirrorNode, typography: BlockTypography): RichInlineItem {
  const font = fontString(markedFont(typography, child.marks));
  return markedItem({ text: child.text ?? child.textContent, font }, child.marks);
}

// A text node's pieces, cut where a citation's identifier starts and ends: each identifier piece
// is one unbreakable item, as the stylesheet keeps it whole (DOCE-REFERENCES-1.13), and is its own
// element on the line, as the identifier's decoration draws it.
export function textPieces(
  child: ProseMirrorNode,
  { offset, typography, identifiers, inserted }: PieceInput,
): { item: RichInlineItem; offset: number }[] {
  const item = textItem(child, typography);
  const end = offset + child.nodeSize;
  const inside = identifiers.filter(([from, to]) => from < end && to > offset);
  // Text inserted inside the node is drawn between two of its pieces.
  if (!inside.length && !inserted.length) return [{ item, offset }];
  const cuts = [...new Set([offset, ...inside.flat(), ...inserted, end])]
    .filter((cut) => cut >= offset && cut <= end)
    .sort((a, b) => a - b);
  const pieces: { item: RichInlineItem; offset: number }[] = [];
  for (let index = 0; index + 1 < cuts.length; index += 1) {
    const from = cuts[index] ?? offset;
    const to = cuts[index + 1] ?? end;
    const text = item.text.slice(from - offset, to - offset);
    const whole = inside.some(([start, stop]) => start <= from && to <= stop);
    const built: RichInlineItem = { ...item, text };
    if (whole) built.break = 'never';
    pieces.push({ item: built, offset: from });
  }
  return pieces;
}

interface PieceInput {
  readonly offset: number;
  readonly typography: BlockTypography;
  /** The block's citation identifiers, as content ranges. */
  readonly identifiers: readonly (readonly [number, number])[];
  /** The insertion offsets strictly inside this text node. */
  readonly inserted: readonly number[];
}
