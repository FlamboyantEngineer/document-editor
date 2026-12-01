// Comparing two versions of a document block by block. Blocks are matched by their element id, so
// a block keeps its identity through edits and moves; the parts of a block split across pages are
// one block. Comments are left out, and so are suggestions: a block's text is its text with every
// suggestion rejected, and the blocks a suggestion inserts are not compared, or, when asked, with
// every suggestion accepted.

import type { Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import { commonSubsequence } from './common-subsequence.js';
import { diffText, type TextSegment } from './text-diff.js';
import { type CompareSuggestions, containersOf, readVersionBlock } from './version-blocks.js';
import {
  collectVersionBlocks,
  isPageChrome,
  type VersionBlock,
  withoutLengths,
} from './version-collect.js';
import { pairUnmatchedBlocks } from './version-pairing.js';
import { tableOf, tableText, type VersionTable, wholeTables } from './version-tables.js';

export type { CompareSuggestions } from './version-blocks.js';

/** How a block changed between two versions. */
export type VersionChangeKind = 'insertion' | 'deletion' | 'modification' | 'formatting' | 'move';

/** A target a block's runs point to: a link's address, or what a reference cites. */
export type VersionChangeTarget = 'link' | 'reference';

/** One block's change, placed in the newer version. */
export interface VersionChange {
  readonly kind: VersionChangeKind;
  /** The block's element id, if it has one. */
  readonly id: string | null;
  /**
   * The block's parts in the newer version. A deleted block has none; it is placed before the
   * block in `at`, or after it when it was the last.
   */
  readonly parts: readonly { readonly from: number; readonly to: number }[];
  /** For a deletion: the newer version's block it was before, or after when `after` is true. */
  readonly at: { readonly from: number; readonly to: number; readonly after: boolean } | null;
  /** The block's text in the newer version, or the deleted block's text. */
  readonly text: string;
  /** The block's text in the older version, for a block both versions hold. */
  readonly previousText: string | null;
  /** What the text kept, inserted and deleted, for a block whose text changed. */
  readonly segments: readonly TextSegment[];
  /** Each character of `text`'s position in the newer version; none for a deletion. */
  readonly positions: readonly number[];
  /** For a modification, or a move: whether its formatting or its containers changed too. */
  readonly formatChanged?: boolean | undefined;
  /**
   * For a move: whether its text, a target, its kind or its containers changed too, as a
   * modification's do; its `segments` then say what its text kept, inserted and deleted.
   */
  readonly modified?: boolean | undefined;
  /** For a block both versions hold: whether the containers it sits in changed. */
  readonly structureChanged?: boolean | undefined;
  /** For a block both versions hold: the kinds of target whose address changed. */
  readonly targets?: readonly VersionChangeTarget[] | undefined;
  /** For a modification: whether only values the document generates changed. */
  readonly generated?: boolean | undefined;
  /**
   * For an insertion or a deletion: whether it is a whole table, with its caption, counted once.
   * Its id is the table's, and its text holds a line per row, its cells separated by ` | `.
   */
  readonly table?: boolean | undefined;
  /**
   * For a footnote's entry: its footnote's id. Its change shows in the footnote area and counts
   * with the block holding the footnote's marker; a deleted entry shows as its struck marker.
   */
  readonly note?: string | undefined;
  /**
   * For a block both versions hold: the text of the footnote of each object character (`￼`) of
   * its older text, null for another object, when it marked footnotes.
   */
  readonly previousNotes?: readonly (string | null)[] | undefined;
}

/** An older version read once, so newer versions are compared with it without reading it again. */
export interface OlderVersion {
  readonly doc: ProseMirrorNode;
  /** How it was read, and how versions are compared with it. */
  readonly options: CompareOptions;
  readonly blocks: readonly VersionBlock[];
  readonly byKey: ReadonlyMap<string, VersionBlock>;
}

/** How two versions are compared. */
export interface CompareOptions {
  /** How the versions' suggestions count. Defaults to rejected. */
  readonly suggestions?: CompareSuggestions | undefined;
  /**
   * Whether a block whose only change is in values the document generates counts as modified.
   * Defaults to false.
   */
  readonly generated?: boolean | undefined;
}

// The keys both versions hold that keep their order: a longest common subsequence.
function keptInOrder(older: readonly string[], newer: readonly string[]): Set<string> {
  return new Set(commonSubsequence(older, newer).map(([index]) => older[index] ?? ''));
}

// The kinds of target whose address changed between a block's versions.
function changedTargets(newer: VersionBlock, older: VersionBlock): VersionChangeTarget[] {
  const targets: VersionChangeTarget[] = [];
  if (newer.links !== older.links) targets.push('link');
  if (newer.references !== older.references) targets.push('reference');
  return targets;
}

// How a block both versions hold changed: moved; its own text or a target changed; its formatting
// or containers changed; or, when asked, only what the document generates in it changed.
function kindOf(
  facts: { moved: boolean; edited: boolean; formatted: boolean; generated: boolean },
  options: CompareOptions,
): VersionChangeKind | null {
  if (facts.moved) return 'move';
  if (facts.edited) return 'modification';
  if (facts.formatted) return 'formatting';
  return facts.generated && options.generated ? 'modification' : null;
}

function changeOf(
  newer: VersionBlock,
  older: VersionBlock,
  { moved, options }: { moved: boolean; options: CompareOptions },
): VersionChange | null {
  const textChanged = newer.text !== older.text;
  const targets = changedTargets(newer, older);
  const structureChanged = newer.container !== older.container;
  const formatChanged =
    newer.containerFormat !== older.containerFormat ||
    withoutLengths(newer.format) !== withoutLengths(older.format);
  // A changed kind, container or object, such as a heading's level, a list's kind, a cell's span or
  // an image's source, changes what the block holds, as an edit of its text does.
  const edited =
    newer.authored !== older.authored ||
    targets.length > 0 ||
    structureChanged ||
    newer.content !== older.content;
  const generated = textChanged || newer.generated !== older.generated;
  // Without a text change, runs that changed length were formatted apart or together.
  const formatted = formatChanged || (!textChanged && newer.format !== older.format);
  const kind = kindOf({ moved, edited, formatted, generated }, options);
  if (!kind) return null;
  const modified = kind === 'modification' || (kind === 'move' && edited);
  return {
    kind,
    id: newer.id,
    parts: newer.parts,
    at: null,
    text: newer.text,
    previousText: older.text,
    segments: textChanged ? diffText(older.text, newer.text) : [],
    positions: newer.positions,
    formatChanged: modified && formatChanged,
    ...(kind === 'move' ? { modified } : {}),
    structureChanged,
    targets,
    generated: kind === 'modification' && !edited,
    ...footnotesOf(newer, older),
  };
}

// A changed block's footnote facts: its own footnote, and its older text's footnotes.
const footnotesOf = (newer: VersionBlock, older: VersionBlock) => ({
  ...(newer.note === undefined ? {} : { note: newer.note }),
  ...(older.objectNotes ? { previousNotes: older.objectNotes } : {}),
});

/** What deleted blocks are placed by: the newer version's blocks, its last, the tables gone whole. */
interface DeletionPlaces {
  readonly newerByKey: ReadonlyMap<string, VersionBlock>;
  readonly last: VersionBlock | undefined;
  readonly tables: ReadonlySet<string>;
}

// Where a deleted block goes: before the next block the newer version still holds, else at its end.
// Footnote entries are neither placed nor places: a deleted footnote shows as its struck marker.
// A whole table deleted, from its blocks, in order, is one deletion.
function deletionsTogether(pending: readonly VersionBlock[], tables: ReadonlySet<string>) {
  const groups: { id: string | null; text: string; table?: boolean }[] = [];
  for (const block of pending) {
    const table = block.table && tables.has(block.table.id) ? block.table.id : null;
    const last = groups.at(-1);
    if (table === null) groups.push({ id: block.id, text: block.text });
    else if (last?.table && last.id === table) continue;
    else {
      const blocks = pending.filter((each) => each.table?.id === table);
      groups.push({ id: table, text: tableText(blocks), table: true });
    }
  }
  return groups;
}

function deletionsOf(
  older: readonly VersionBlock[],
  { newerByKey, last, tables }: DeletionPlaces,
): VersionChange[] {
  const changes: VersionChange[] = [];
  let pending: VersionBlock[] = [];
  const place = (at: VersionChange['at']) => {
    for (const { id, text, table } of deletionsTogether(pending, tables)) {
      changes.push({
        kind: 'deletion',
        id,
        parts: [],
        at,
        text,
        previousText: text,
        segments: [],
        positions: [],
        ...(table ? { table } : {}),
      });
    }
    pending = [];
  };
  for (const block of older) {
    if (block.note !== undefined) continue;
    const kept = newerByKey.get(block.key);
    if (!kept) pending.push(block);
    else if (pending.length) place({ ...firstPart(kept), after: false });
  }
  if (pending.length) place(last ? { ...lastPart(last), after: true } : null);
  return changes;
}

const firstPart = (block: VersionBlock) => block.parts[0] ?? { from: 0, to: 0 };
const lastPart = (block: VersionBlock) => block.parts.at(-1) ?? { from: 0, to: 0 };

const insertionOf = (block: VersionBlock): VersionChange => ({
  kind: 'insertion',
  id: block.id,
  parts: block.parts,
  at: null,
  text: block.text,
  previousText: null,
  segments: [],
  positions: block.positions,
  ...(block.note === undefined ? {} : { note: block.note }),
});

// A table only the newer version holds, whole: one insertion over it and its caption.
function tableInsertion(table: VersionTable, blocks: readonly VersionBlock[]): VersionChange {
  const text = tableText(blocks.filter((block) => block.table?.id === table.id));
  return {
    kind: 'insertion',
    id: table.id,
    parts: [{ from: table.from, to: table.to }],
    at: null,
    text,
    previousText: null,
    segments: [],
    positions: [],
    table: true,
  };
}

/** Reads an older version's blocks, to compare newer versions with it (`compareWithOlder`). */
export function readOlderVersion(doc: ProseMirrorNode, options: CompareOptions = {}): OlderVersion {
  const blocks = collectVersionBlocks(doc, options.suggestions);
  return { doc, options, blocks, byKey: new Map(blocks.map((block) => [block.key, block])) };
}

// Whether a text block compares by its element id alone: whole, not a block a suggestion inserts,
// and neither inside a block read as one nor in the regions drawn around the content.
function comparesAlone(node: ProseMirrorNode, $pos: ResolvedPos): boolean {
  const { dataId, splitPartIndex, suggestionSplitKind } = node.attrs;
  if (typeof dataId !== 'string' || !node.isTextblock) return false;
  if ((splitPartIndex ?? null) !== null || (suggestionSplitKind ?? null) !== null) return false;
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const outer = $pos.node(depth);
    if (outer.isAtom || isPageChrome(outer)) return false;
  }
  return true;
}

/**
 * How the text block at a position changed from an older version, compared alone, after a change
 * that only typed in it: `shown` is the change the block showed before, which says whether it
 * moved or was inserted, as typing changes neither. Null for a block that reads as it did;
 * undefined for a block that cannot be compared alone, such as one without an element id or a part
 * of a split block, whose versions are compared whole.
 */
export function compareBlockWithOlder(
  older: OlderVersion,
  newer: ProseMirrorNode,
  { pos, shown }: { pos: number; shown: VersionChange | undefined },
): VersionChange | null | undefined {
  const node = newer.nodeAt(pos);
  const $pos = newer.resolve(pos);
  if (!node || !comparesAlone(node, $pos)) return undefined;
  const id = String(node.attrs.dataId);
  const suggestions = older.options.suggestions ?? 'rejected';
  const { container, containerFormat, generated, parent } = containersOf($pos, suggestions);
  const read = readVersionBlock(node, { pos, suggestions, generated });
  const parts = [{ from: pos, to: pos + node.nodeSize }];
  const type = node.type.name;
  // A block that marks a footnote reads its footnote's text, which is read with the whole version.
  if (read.objects.some((note) => note !== null)) return undefined;
  const table = tableOf($pos);
  const block = { ...read, key: id, id, type, parts, container, containerFormat, parent, table };
  if (shown?.kind === 'insertion') return insertionOf(block);
  const previous = older.byKey.get(id);
  if (!previous) return undefined;
  return changeOf(block, previous, { moved: shown?.kind === 'move', options: older.options });
}

/** Where a change is among a version's changes: a deletion comes before the block it is placed at. */
export const placeOfVersionChange = (change: VersionChange): number =>
  change.parts[0]?.from ?? (change.at ? change.at.from - (change.at.after ? -0.5 : 0.5) : 0);

/**
 * The changes from an older version of a document to a newer one, in the newer one's order:
 * blocks inserted, deleted, moved, with changed text or targets, or with changed formatting or
 * containers only. Blocks without element ids that are alike enough compare as one block. Both
 * versions' suggestions count as rejected, or as accepted when asked.
 */
export function compareVersions(
  older: ProseMirrorNode,
  newer: ProseMirrorNode,
  options: CompareOptions = {},
): VersionChange[] {
  return compareWithOlder(readOlderVersion(older, options), newer);
}

/**
 * The changes from an older version read before (`readOlderVersion`) to a newer one, as
 * `compareVersions` gives them with the options the older version was read with.
 */
export function compareWithOlder(older: OlderVersion, newer: ProseMirrorNode): VersionChange[] {
  const { options } = older;
  const before = older.blocks;
  const after = collectVersionBlocks(newer, options.suggestions);
  pairUnmatchedBlocks(before, after);
  const olderByKey = older.byKey;
  const newerByKey = new Map(after.map((block) => [block.key, block]));
  const kept = keptInOrder(
    before.filter((block) => newerByKey.has(block.key)).map((block) => block.key),
    after.filter((block) => olderByKey.has(block.key)).map((block) => block.key),
  );
  const tables = wholeTables(before, after);
  const changes: VersionChange[] = [];
  const tablesShown = new Set<string>();
  for (const block of after) {
    const previous = olderByKey.get(block.key);
    const table = block.table && tables.inserted.has(block.table.id) ? block.table : null;
    if (table && !tablesShown.has(table.id)) changes.push(tableInsertion(table, after));
    if (table) {
      tablesShown.add(table.id);
      continue;
    }
    const change = previous
      ? changeOf(block, previous, { moved: !kept.has(block.key) && !block.note, options })
      : insertionOf(block);
    if (change) changes.push(change);
  }
  const last = after.findLast((block) => block.note === undefined);
  changes.push(...deletionsOf(before, { newerByKey, last, tables: tables.deleted }));
  return changes.sort((a, b) => placeOfVersionChange(a) - placeOfVersionChange(b));
}
