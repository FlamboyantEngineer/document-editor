// Splits a list of contents between its entries. The editor measures where each entry's row sits;
// a part shows a range of the entries, and the parts after the first show no title.

import type { LayoutBlock, SplitBlock, SplitContext } from './page-layout.js';

/** Where a row sits, measured from the top of its block. */
export interface RowLayout {
  readonly top: number;
  readonly bottom: number;
  /** Where each line of the row's text starts, when the layout engine laid it out. */
  readonly starts?: readonly number[] | undefined;
}

/** What the editor measured a list of contents from: one layout per entry row it shows. */
export interface RowsMeasurement {
  readonly kind: 'rows';
  readonly rows: readonly RowLayout[];
  /** Where the title's lines start, and the lines of what the list shows when it lists nothing. */
  readonly title?: readonly number[] | undefined;
  readonly empty?: readonly number[] | undefined;
}

/**
 * A list of contents split after the last fitting entry. If even an empty sheet cannot hold
 * the first row, isolate it with its title so the other entries can continue.
 */
export function splitContents(
  block: LayoutBlock,
  fitting: number,
  context?: SplitContext,
): SplitBlock | null {
  if (block.measurement?.kind !== 'rows') return null;
  const { rows } = block.measurement;
  let fit = 0;
  while (fit < rows.length && (rows[fit]?.bottom ?? Number.POSITIVE_INFINITY) <= fitting) fit += 1;
  if (!fit && context && context.remainingHeight >= context.pageHeight) fit = 1;
  const next = rows[fit];
  const last = rows[fit - 1];
  if (!fit || !next || !last) return null;
  const { node } = block;
  const start = Number(node.attrs.entryStart) || 0;
  const split = start + fit;
  return {
    head: {
      ...block,
      node: node.type.create({ ...node.attrs, entryEnd: split }, null, node.marks),
      height: last.bottom,
      measurement: { kind: 'rows', rows: rows.slice(0, fit) },
    },
    tail: [
      {
        ...block,
        node: node.type.create(
          { ...node.attrs, entryStart: split, showTitle: false },
          null,
          node.marks,
        ),
        height: Math.max(1, block.height - next.top),
        breakBefore: true,
        measurement: {
          kind: 'rows',
          rows: rows
            .slice(fit)
            .map((row) => ({ top: row.top - next.top, bottom: row.bottom - next.top })),
        },
      },
    ],
  };
}
