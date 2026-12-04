// Text blocks (paragraphs, headings, code, captions, footnote entries) as the text layout engine
// lays them out, with the margins the stylesheet gives them where they stand: none in a header or
// a footer, and a paragraph none in a list item or a table cell.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { isString } from '../../utils/value-guards.js';
import type { Writable } from '../../utils/writable.js';
import { lineTableMeasurement, type TextBlockPlace } from '../text-layout.js';
import { type BlockContext, type BlockParent, type Laid, laid, notLaid } from './context.js';

// Where the stylesheet zeroes a paragraph's margins (`li > p`, `td > p`).
const PARAGRAPH_FLUSH: ReadonlySet<BlockParent> = new Set(['list-item', 'cell', 'region']);

function flushMargins(node: ProseMirrorNode, parent: BlockParent): boolean {
  if (parent === 'region') return true;
  return node.type.name === 'paragraph' && PARAGRAPH_FLUSH.has(parent);
}

// The blocks a table cell's alignment moves: the stylesheet draws code at its own alignment.
const CELL_ALIGNED: ReadonlySet<string> = new Set(['paragraph', 'heading']);

/** A text block's height, margins and lines at the context's width. */
export function layTextBlock(context: BlockContext, node: ProseMirrorNode): Laid {
  const { options, place, parent } = context;
  const align = place.align ?? (CELL_ALIGNED.has(node.type.name) ? place.cellAlign : undefined);
  const scope = place.scope ?? null;
  // A caption's label, drawn before its text in the caption label font.
  const label = options.labelOf?.(node);
  const footnoteNumber =
    node.type.name === 'footnote_entry' ? options.footnoteOf?.(node) : undefined;
  const textPlace: Writable<TextBlockPlace> = { width: place.width, scope };
  if (label) textPlace.label = label;
  if (footnoteNumber !== undefined) textPlace.footnoteNumber = footnoteNumber;
  if (place.variables) textPlace.variables = place.variables;
  if (place.region === 'header' || place.region === 'footer') textPlace.inRegion = true;
  if (align) textPlace.align = align;
  const result = options.text.layoutText(node, textPlace);
  if (!result.ok) return notLaid(node, result.reason);
  const { table } = result;
  const margins = flushMargins(node, parent)
    ? { marginTop: 0, marginBottom: 0 }
    : options.text.typography(node, scope);
  return laid({
    node,
    height: table.height + table.overhead,
    marginTop: margins.marginTop,
    marginBottom: margins.marginBottom,
    measurement: lineTableMeasurement(table, 0, node),
  });
}

/**
 * How much taller a later part's caption is than the caption itself, `height` tall: it shows the
 * caption's text and its kind's continued suffix after the same label, at the same width
 * (DOCE-PAGINATION-11.2); 0 for a caption that is already a later part's.
 */
export function continuedCaptionGrowth(
  context: BlockContext,
  caption: ProseMirrorNode,
  height: number,
): number {
  if (isString(caption.attrs.continuedText)) return 0;
  const continued = caption.type.create({ ...caption.attrs, continuedText: caption.textContent });
  const label = context.options.labelOf?.(caption);
  const labelOf = (node: ProseMirrorNode) =>
    node === continued ? label : context.options.labelOf?.(node);
  const result = layTextBlock({ ...context, options: { ...context.options, labelOf } }, continued);
  return result.ok ? result.block.height - height : 0;
}
