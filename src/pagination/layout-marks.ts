// What marks a layout: the transaction that moves a projection onto new pages carries what the
// layouts had done (`getLayoutStats`), and the laid-out document how its pages were filled
// (`getPageMetrics`).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, PluginKey, type Transaction } from 'prosemirror-state';
import type { PageMetric } from './page-metric.js';
import type { PageRegionName } from './page-regions.js';
import type { PaginationStats } from './pagination-stats.js';

/** Marks the transactions that move a projection onto new pages. */
export const paginationKey = new PluginKey<boolean>('pagination');

// What the layouts had done and the regions a layout cut off, on the transaction a layout moves
// the editor with.
const laidKey = new PluginKey('pagination-laid');

interface LaidMark {
  readonly stats: PaginationStats;
  readonly clipped: readonly PageRegionName[];
}

// The marks of the transactions a layout moved the editor with, by transaction.
const laidMarks = new WeakMap<Transaction, LaidMark>();

function laidMark(tr: Transaction): LaidMark | null {
  return laidMarks.get(tr) ?? null;
}

const NONE_CLIPPED: readonly PageRegionName[] = [];

// The pages each laid-out document was laid out as, in order.
const laidOut = new WeakMap<ProseMirrorNode, readonly PageMetric[]>();

/**
 * How the pages of the document a state shows were laid out, in order: what their blocks take of
 * the height they have. None until a layout, and after a change until the next one.
 */
export function getPageMetrics(state: Pick<EditorState, 'doc'>): readonly PageMetric[] | null {
  return laidOut.get(state.doc) ?? null;
}

/**
 * Records how the pages of a laid-out document were laid out (`getPageMetrics`), and marks the
 * transaction that moved onto them as a layout's, with what the layouts had done (`getLayoutStats`),
 * out of the undo history.
 */
export function markLayout(
  tr: Transaction,
  laid: {
    readonly metrics: readonly PageMetric[];
    readonly stats: PaginationStats;
    readonly clipped?: readonly PageRegionName[] | undefined;
  },
): Transaction {
  laidOut.set(tr.doc, laid.metrics);
  laidMarks.set(tr, { stats: laid.stats, clipped: laid.clipped ?? NONE_CLIPPED });
  return tr.setMeta(laidKey, true).setMeta(paginationKey, true).setMeta('addToHistory', false);
}

/** Whether a transaction moved the editor onto new pages, rather than changing its content. */
export function isPaginationTransaction(tr: Transaction): boolean {
  return tr.getMeta(paginationKey) === true;
}

/**
 * What its pagination's layouts had done (`PagedProjection.stats`) when a transaction moved the editor
 * onto new pages; null for any other transaction.
 */
export function getLayoutStats(tr: Transaction): PaginationStats | null {
  return laidMark(tr)?.stats ?? null;
}

/**
 * The page headers and footers a layout cut off, as taller than a third of their page's text
 * height (DOCE-PAGINATION-11.10), when a transaction moved the editor onto new pages; null for any
 * other transaction.
 */
export function getClippedRegions(tr: Transaction): readonly PageRegionName[] | null {
  return laidMark(tr)?.clipped ?? null;
}
