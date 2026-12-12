// What marks a layout: the transaction that moves a projection onto new pages carries what the
// layouts had done (`getLayoutStats`), and the projection state how its pages were filled
// (`getPageMetrics`).

import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import type { PageMetric } from './page-metric.js';
import type { PageRegionName } from './page-regions.js';
import type { PaginationStats } from './pagination-stats.js';

type PageMetrics = readonly PageMetric[] | null;

/** Marks the transactions that move a projection onto new pages. */
export const paginationKey = new PluginKey<PageMetrics>('pagination');

interface LaidMark {
  readonly metrics: readonly PageMetric[];
  readonly stats: PaginationStats;
  readonly clipped?: readonly PageRegionName[] | undefined;
}

// The marks of the transactions a layout moved the editor with, by transaction.
const laidMarks = new WeakMap<Transaction, LaidMark>();

const NONE_CLIPPED: readonly PageRegionName[] = [];

/** A layout can change page geometry without changing the document shared by two views. */
export function createPageMetrics(): Plugin<PageMetrics> {
  return new Plugin<PageMetrics>({
    key: paginationKey,
    state: {
      init: () => null,
      apply: (tr, previous) => laidMarks.get(tr)?.metrics ?? (tr.docChanged ? null : previous),
    },
  });
}

/**
 * The metrics of this projection state, in page order. Returns null for a canonical state or
 * after a document change until the next layout.
 */
export function getPageMetrics(state: EditorState): PageMetrics {
  return paginationKey.getState(state) ?? null;
}

/**
 * Records how the pages of a laid-out document were laid out (`getPageMetrics`), and marks the
 * transaction that moved onto them as a layout's, with what the layouts had done (`getLayoutStats`),
 * out of the undo history.
 */
export function markLayout(tr: Transaction, laid: LaidMark): Transaction {
  laidMarks.set(tr, laid);
  return tr.setMeta(paginationKey, true).setMeta('addToHistory', false);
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
  return laidMarks.get(tr)?.stats ?? null;
}

/**
 * The page headers and footers a layout cut off, as taller than a third of their page's text
 * height (DOCE-PAGINATION-11.10), when a transaction moved the editor onto new pages; null for any
 * other transaction.
 */
export function getClippedRegions(tr: Transaction): readonly PageRegionName[] | null {
  const laid = laidMarks.get(tr);
  return laid ? (laid.clipped ?? NONE_CLIPPED) : null;
}
