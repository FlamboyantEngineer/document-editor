// Splits a node holding an object after its caption, a table's or a code block's, as its object
// splits. Each part holds a caption: the first the caption itself, a later one an empty caption
// showing its text (`continuedText`), which the pages do not edit, with the continued suffix: a
// later part is as much taller as that caption is (`continuedCaption`).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { isString } from '../../utils/value-guards.js';
import type { BlockMeasurement, LayoutBlock, SplitBlock, SplitContext } from './page-layout.js';

type Split = (block: LayoutBlock, fitting: number, context?: SplitContext) => SplitBlock | null;

// The caption each later part's caption repeats, which numbers it.
const repeats = new WeakMap<ProseMirrorNode, ProseMirrorNode>();

/**
 * The caption a later part's caption repeats, which holds no text and no element id of its own, so
 * its label is the one the caption it repeats shows; undefined for any other node.
 */
export function repeatedCaptionOf(caption: ProseMirrorNode): ProseMirrorNode | undefined {
  return repeats.get(caption);
}

/**
 * How much taller a later part's caption is than the first part's (`continuedCaption` of the
 * holder's measurement); 0 when the measurement does not say.
 */
export function continuedCaptionOf(measurement: BlockMeasurement | undefined): number {
  const growth = (measurement?.kind !== 'rows' && measurement?.continuedCaption) || 0;
  return Number.isFinite(growth) ? growth : 0;
}

// A later part with the room its caption takes beyond the first part's: in its height, and in the
// overhead each of its own later parts repeats, whose captions are already the same.
function grownBy(part: LayoutBlock, growth: number): LayoutBlock {
  if (!growth) return part;
  const height = part.height + growth;
  const measured = part.measurement;
  if (!measured || measured.kind === 'rows') return { ...part, height };
  const overhead = measured.overhead === undefined ? {} : { overhead: measured.overhead + growth };
  return { ...part, height, measurement: { ...measured, ...overhead, continuedCaption: 0 } };
}

// A later part split again repeats the text its own empty caption shows.
export function repeatCaption(caption: ProseMirrorNode, visible = true) {
  const shown: unknown = caption.attrs.continuedText;
  const text = isString(shown) ? shown : caption.textContent;
  const repeated = caption.type.create({ continuedText: visible ? text : null });
  if (visible) repeats.set(repeated, caption);
  return repeated;
}

/** A holder split as its object splits, the holder measured by its object. */
export function splitHeldWith(splitObject: Split): Split {
  return (block, fitting, context) => {
    const { node } = block;
    const caption = node.firstChild;
    const object = node.lastChild;
    if (node.childCount !== 2 || !caption || !object) return null;
    const split = splitObject({ ...block, node: object }, fitting, context);
    if (!split) return null;
    const holder = (part: ProseMirrorNode, line: ProseMirrorNode) => {
      const splitPartIndex: unknown = part.attrs.splitPartIndex;
      return node.type.create({ ...node.attrs, splitPartIndex }, [line, part]);
    };
    const repeated = repeatCaption(caption);
    const growth = continuedCaptionOf(block.measurement);
    return {
      head: { ...split.head, node: holder(split.head.node, caption) },
      tail: split.tail.map((part) => ({
        ...grownBy(part, growth),
        node: holder(part.node, repeated),
      })),
    };
  };
}
