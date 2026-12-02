// Two readers deciding one suggested split or join at the same moment, as each sees it pending
// (DOCE-SUGGESTIONS-2.10). A split's two halves copy the block they split, and a join's joined
// block copies the blocks it joins, so an acceptance and a rejection each delete the copy the other
// keeps, and two acceptances of a join each add the joined text. The shared document cannot move
// text, so no way of sending a decision keeps both forms whole: each reader's editor remembers the
// splits and joins it decided, and when a change from elsewhere leaves neither form, it repairs the
// document to the accepted form, which wins. Every editor that repairs makes the same change, so
// repairs that cross remove what they doubled.

import type { RichTextPluginContribution } from '@flamboyantengineer/ui-components/rich-text-editor';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import {
  type DecidedBlocks,
  decidedBlocksOf,
  elementIdOf,
  siblingsFrom,
} from './decided-blocks.js';
import { createKeptTyping, type KeptTypingOptions } from './kept-typing.js';
import { suggestionDecisionOf } from './suggestion-decisions.js';
import { isRemoteTransaction } from './transaction-kind.js';

/** How many decided splits and joins an editor remembers; the oldest go first. */
const KEPT = 16;

const decisionRepairKey = new PluginKey<readonly DecidedBlocks[]>('decision-repair');

let keys = 0;
const nextKey = () => (keys += 1);

// The records moved through a change, each kept while its first block is still where it maps.
function mapRecords(tr: Transaction, records: readonly DecidedBlocks[]): DecidedBlocks[] {
  return records.flatMap((record) => {
    const pos = tr.mapping.map(record.pos, 1);
    return elementIdOf(tr.doc.nodeAt(pos)) === record.first ? [{ ...record, pos }] : [];
  });
}

function applyRecords(
  tr: Transaction,
  records: readonly DecidedBlocks[],
  isRemote: (tr: Transaction) => boolean,
): readonly DecidedBlocks[] {
  const mapped = tr.docChanged ? mapRecords(tr, records) : records;
  const report = isRemote(tr) ? null : suggestionDecisionOf(tr);
  if (!report) return mapped;
  const ids = new Set(report.suggestions.map((each) => each.id));
  const added = decidedBlocksOf(tr, { decision: report.decision, ids, nextKey });
  return added.length ? [...mapped, ...added].slice(-KEPT) : mapped;
}

/** The blocks a record's accepted form adds to its rejected one: a split's later halves. */
function addedBlocks(record: DecidedBlocks): ProseMirrorNode[] {
  const rejected = new Set(record.rejected.map(elementIdOf));
  return record.accepted.filter((node) => !rejected.has(elementIdOf(node)));
}

interface Seen {
  readonly before: readonly ProseMirrorNode[];
  readonly after: readonly ProseMirrorNode[];
}

const holding = (run: readonly ProseMirrorNode[], id: string | null) =>
  run.find((node) => elementIdOf(node) === id);

// The blocks to put back after a split's first block when a change left neither form: the split's
// later halves gone and their text not in the first block. A half the change deleted comes back as
// it was before; the halves a rejecting reader never had come back as accepting leaves them.
function lostHalves(record: DecidedBlocks, { before, after }: Seen): ProseMirrorNode[] | null {
  const added = addedBlocks(record);
  const lost = added.map((node) => node.textContent).join('');
  const [was, is] = [before[0], after[0]];
  if (!lost || !was || !is || added.some((node) => holding(after, elementIdOf(node)))) return null;
  if (is.textContent.endsWith(lost)) return null;
  const deleted = added.some((node) => holding(before, elementIdOf(node)));
  const [accepted, rejected] = [record.accepted[0], record.rejected[0]];
  const cut = Boolean(
    accepted && rejected && was.content.eq(rejected.content) && is.content.eq(accepted.content),
  );
  if (!deleted && !cut) return null;
  return added.map((node) => holding(before, elementIdOf(node)) ?? node);
}

// The range of a joined block's text that a second acceptance added again, from the block's start:
// the joined text is what is left without it. Null when the block holds anything else.
function doubledRange(record: DecidedBlocks, { before, after }: Seen) {
  const joined = record.accepted[0];
  const [was, is] = [before[0], after[0]];
  if (!joined || !was || !is || !was.content.eq(joined.content)) return null;
  const extra = is.content.size - joined.content.size;
  if (extra <= 0) return null;
  const end = joined.content.findDiffEnd(is.content);
  const starts = [joined.content.findDiffStart(is.content), end && end.b - extra];
  for (const start of starts) {
    if (start === null || start === undefined || start < 0 || start > joined.content.size) continue;
    const left = is.content.cut(0, start).append(is.content.cut(start + extra));
    const again = is.content.cut(start, start + extra).textBetween(0, extra, '', '');
    if (left.eq(joined.content) && again && joined.textContent.includes(again))
      return { from: start, to: start + extra };
  }
  return null;
}

// The second of two equal halves that two repairs put back at once, or null.
function repeatedHalf(record: DecidedBlocks, after: readonly ProseMirrorNode[]): number | null {
  const ids = new Set(addedBlocks(record).map(elementIdOf));
  let offset = 0;
  for (let index = 0; index + 1 < after.length; index += 1) {
    const [node, next] = [after[index], after[index + 1]];
    if (!node || !next) break;
    offset += node.nodeSize;
    if (ids.has(elementIdOf(node)) && elementIdOf(next) === elementIdOf(node) && next.eq(node))
      return offset;
  }
  return null;
}

// Repairs one record's blocks on `tr`, which `after` and the record's position describe.
function repair(tr: Transaction, record: DecidedBlocks, seen: Seen): void {
  const pos = tr.mapping.map(record.pos, 1);
  const head = seen.after[0];
  if (!head) return;
  if (record.accepted.length > record.rejected.length) {
    const halves = lostHalves(record, seen);
    if (halves) {
      tr.insert(pos + head.nodeSize, halves);
      return;
    }
    const repeated = repeatedHalf(record, seen.after);
    const node = repeated === null ? null : tr.doc.nodeAt(pos + repeated);
    if (repeated !== null && node) tr.delete(pos + repeated, pos + repeated + node.nodeSize);
    return;
  }
  const doubled = doubledRange(record, seen);
  if (doubled) tr.delete(pos + 1 + doubled.from, pos + 1 + doubled.to);
}

/**
 * Keeps one suggested split or join in exactly one form when readers decide it at the same moment
 * (DOCE-SUGGESTIONS-2.10): the reader's editor remembers the splits and joins it decided, and when
 * a change from elsewhere leaves a split's later halves gone with their text, it puts them back;
 * when it adds a joined block's text a second time, it removes the second copy.
 */
function createDecisionRepair(options: KeptTypingOptions): Plugin {
  const isRemote = options.isRemote ?? isRemoteTransaction;
  return new Plugin<readonly DecidedBlocks[]>({
    key: decisionRepairKey,
    state: {
      init: () => [],
      apply: (tr, records) => applyRecords(tr, records, isRemote),
    },
    appendTransaction(transactions, oldState, newState) {
      const records = decisionRepairKey.getState(newState) ?? [];
      if (!records.length || !transactions.some((t) => t.docChanged && isRemote(t))) return null;
      const before = new Map((decisionRepairKey.getState(oldState) ?? []).map((r) => [r.key, r]));
      const tr = newState.tr;
      for (const record of [...records].reverse()) {
        const old = before.get(record.key);
        const count = record.accepted.length + record.rejected.length + 2;
        const was = old && siblingsFrom(oldState.doc, { pos: old.pos, count });
        const is = siblingsFrom(newState.doc, { pos: record.pos, count });
        if (was && is) repair(tr, record, { before: was, after: is });
      }
      return tr.docChanged ? tr.setMeta('addToHistory', false) : null;
    },
  });
}

/**
 * The plugins that keep one form of what readers decide and type at the same moment, in their place
 * among the editing's plugins: one suggestion decided twice (`createDecisionRepair`), and typing
 * inside an insertion as it is rejected (`createKeptTyping`).
 */
export const decisionsAtOnce = (options: KeptTypingOptions): RichTextPluginContribution => ({
  name: 'decisions-at-once',
  priority: 498,
  build: () => [createDecisionRepair(options), createKeptTyping(options)],
});
