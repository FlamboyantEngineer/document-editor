// Comparing two versions of a document block by block. Blocks are matched by their element id, so
// a block keeps its identity through edits and moves; the parts of a block split across pages are
// one block. Comments are left out, and so are suggestions: a block's text is its text with every
// suggestion rejected, and the blocks a suggestion inserts are not compared, or, when asked, with
// every suggestion accepted.

import type { Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import { isString } from '../utils/value-guards.js';
import type { Writable } from '../utils/writable.js';
import { commonSubsequence } from './common-subsequence.js';
import { diffText, type TextSegment } from './text-diff.js';
import { type CompareSuggestions, containersOf, readVersionBlock } from './version-blocks.js';
import {
  collectVersionBlocks,
  isPageChrome,
  type VersionBlock,
  type VersionReadings,
  withoutLengths,
} from './version-collect.js';
import { captionOwner, rowsMovedWhole } from './version-count-groups.js';
import type { DeletedBlock } from './version-deleted-blocks.js';
import { deletionsOf } from './version-deletions.js';
import { pairUnmatchedBlocks } from './version-pairing.js';
import { compareVersionSettings, type VersionSetting } from './version-settings.js';
import { tableOf, tableText, type VersionTable, wholeTables } from './version-tables.js';

export type { CompareSuggestions } from './version-blocks.js';
export type { DeletedBlock } from './version-deleted-blocks.js';
export type { VersionSetting } from './version-settings.js';

/** How a block changed between two versions. */
export type VersionChangeKind =
  'insertion' | 'deletion' | 'modification' | 'formatting' | 'move' | 'settings';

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
  /**
   * For a deletion: the deleted blocks as they show between the newer version's blocks, of their
   * own kind; deletions of one container share them.
   */
  readonly shown?: DeletedBlock | undefined;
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
   * What the change counts with, when not its element id alone: changes of one kind that share it
   * count once (DOCE-VERSIONS-1.13), such as the moves of a table row's blocks, or a caption
   * inserted or deleted with its object, which shares the object's id. Opaque otherwise.
   */
  readonly countsWith?: string | undefined;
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
  /** For the same block: the number each of those footnotes had in the older version. */
  readonly previousNoteNumbers?: readonly (number | null)[] | undefined;
  /**
   * For a block both versions hold: the positions of the objects in its text both versions keep
   * whose attributes or content changed, such as a mention's person or a picture's source.
   */
  readonly changedObjects?: readonly number[] | undefined;
  /** For a block both versions hold: the object of each object character of its older text. */
  readonly previousObjects?: readonly ProseMirrorNode[] | undefined;
  /**
   * For a change of a setting (`settings`): which, of the document or of a section. Its `text` and
   * `previousText` read the setting's values, a page header's or footer's as its text; it has no
   * parts and is placed before every block (DOCE-VERSIONS-1.14).
   */
  readonly setting?: VersionSetting | undefined;
}

/** An older version read once, so newer versions are compared with it without reading it again. */
export interface OlderVersion {
  readonly doc: ProseMirrorNode;
  /** How it was read, and how versions are compared with it. */
  readonly options: CompareOptions;
  readonly blocks: readonly VersionBlock[];
  readonly byKey: ReadonlyMap<string, VersionBlock>;
  /** Its blocks' readings by node, which a newer version takes for the blocks it shares. */
  readonly readings: VersionReadings;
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

// What changed in a block both versions hold, apart from its text. A changed kind, container or
// object, such as a heading's level, a list's kind, a cell's span or an image's source, changes
// what the block holds, as an edit of its text does.
function editsOf(newer: VersionBlock, older: VersionBlock) {
  const targets = changedTargets(newer, older);
  const structureChanged = newer.container !== older.container;
  const formatChanged =
    newer.containerFormat !== older.containerFormat ||
    withoutLengths(newer.format) !== withoutLengths(older.format);
  const edited =
    newer.authored !== older.authored ||
    targets.length > 0 ||
    structureChanged ||
    newer.content !== older.content;
  return { targets, structureChanged, formatChanged, edited };
}

function changeOf(
  newer: VersionBlock,
  older: VersionBlock,
  { moved, options }: { moved: boolean; options: CompareOptions },
): VersionChange | null {
  const textChanged = newer.text !== older.text;
  const { targets, structureChanged, formatChanged, edited } = editsOf(newer, older);
  const generated = textChanged || newer.generated !== older.generated;
  // Without a text change, runs that changed length were formatted apart or together.
  const formatted = formatChanged || (!textChanged && newer.format !== older.format);
  const kind = kindOf({ moved, edited, formatted, generated }, options);
  if (!kind) return null;
  const modified = kind === 'modification' || (kind === 'move' && edited);
  const segments = textChanged ? diffText(older.text, newer.text) : [];
  const changedObjects = modified ? changedObjectsOf(newer, older, segments) : [];
  const versionChange: Writable<VersionChange> = {
    kind,
    id: newer.id,
    parts: newer.parts,
    at: null,
    text: newer.text,
    previousText: older.text,
    segments,
    positions: newer.positions,
    formatChanged: modified && formatChanged,
  };
  if (kind === 'move') versionChange.modified = modified;
  versionChange.structureChanged = structureChanged;
  versionChange.targets = targets;
  versionChange.generated = kind === 'modification' && !edited;
  addFootnotes(versionChange, newer, older);
  if (changedObjects.length) versionChange.changedObjects = changedObjects;
  return versionChange;
}

// Sets a changed block's footnote facts: its own footnote, and its older text's footnotes.
function addFootnotes(
  change: Writable<VersionChange>,
  newer: VersionBlock,
  older: VersionBlock,
): void {
  if (newer.note !== undefined) change.note = newer.note;
  if (older.objectNotes) change.previousNotes = older.objectNotes;
  if (older.objectNumbers) change.previousNoteNumbers = older.objectNumbers;
  if (older.objectNodes.length) change.previousObjects = older.objectNodes;
}
const values = (block: VersionBlock) => block.objectValues.join('\u0000');

/**
 * The positions of the objects a block's text keeps whose value changed: each object character
 * the segments keep, or every one when the text is unchanged, paired with its older one.
 */
function changedObjectsOf(
  newer: VersionBlock,
  older: VersionBlock,
  segments: readonly TextSegment[],
): number[] {
  if (values(newer) === values(older)) return [];
  const changed: number[] = [];
  const at = { older: 0, newer: 0, index: 0 };
  const read = segments.length ? segments : [{ kind: 'kept' as const, text: newer.text }];
  for (const { kind, text } of read) {
    for (const character of text) {
      const object = character === '￼';
      if (
        kind === 'kept' &&
        object &&
        older.objectValues[at.older] !== newer.objectValues[at.newer]
      )
        changed.push(newer.positions[at.index] ?? -1);
      if (object && kind !== 'inserted') at.older += 1;
      if (object && kind !== 'deleted') at.newer += 1;
      if (kind !== 'deleted') at.index += 1;
    }
  }
  return changed.filter((pos) => pos >= 0);
}

const insertionOf = (block: VersionBlock): VersionChange => {
  const owner = captionOwner(block);
  const versionChange: Writable<VersionChange> = {
    kind: 'insertion',
    id: block.id,
    parts: block.parts,
    at: null,
    text: block.text,
    previousText: null,
    segments: [],
    positions: block.positions,
  };
  if (owner !== null) versionChange.countsWith = owner;
  if (block.note !== undefined) versionChange.note = block.note;
  return versionChange;
};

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
  const readings: VersionReadings = new Map();
  const blocks = collectVersionBlocks(doc, options.suggestions, readings);
  const byKey = new Map(blocks.map((block) => [block.key, block]));
  return { doc, options, blocks, byKey, readings };
}

// Whether a text block compares by its element id alone: whole, not a block a suggestion inserts,
// and neither inside a block read as one nor in the regions drawn around the content.
function comparesAlone(node: ProseMirrorNode, $pos: ResolvedPos): boolean {
  const { dataId, splitPartIndex, suggestionSplitKind } = node.attrs;
  if (!isString(dataId) || !node.isTextblock) return false;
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
  const change = changeOf(block, previous, {
    moved: shown?.kind === 'move',
    options: older.options,
  });
  // Typing moves no block, so a move keeps what it counted with.
  return change?.kind === 'move' && shown?.countsWith !== undefined
    ? { ...change, countsWith: shown.countsWith }
    : change;
}

/** Where a change is among a version's changes: a deletion comes before the block it is placed at. */
export const placeOfVersionChange = (change: VersionChange): number =>
  change.parts[0]?.from ?? (change.at ? change.at.from - (change.at.after ? -0.5 : 0.5) : 0);

/**
 * The changes from an older version of a document to a newer one, in the newer one's order:
 * blocks inserted, deleted, moved, with changed text or targets, or with changed formatting or
 * containers only, and, before them, the document's and its sections' settings that changed. Blocks without element ids that are alike enough compare as one block. Both
 * versions' suggestions count as rejected, or as accepted when asked.
 */
export function compareVersions(
  older: ProseMirrorNode,
  newer: ProseMirrorNode,
  options: CompareOptions = {},
): VersionChange[] {
  if (older === newer) return [];
  return compareWithOlder(readOlderVersion(older, options), newer);
}

/**
 * The changes from an older version read before (`readOlderVersion`) to a newer one, as
 * `compareVersions` gives them with the options the older version was read with.
 */
export function compareWithOlder(older: OlderVersion, newer: ProseMirrorNode): VersionChange[] {
  // A version holds no change from itself.
  return newer === older.doc ? [] : changesFrom(older, newer);
}

// The changes from an older version to another newer one (`compareWithOlder`).
function changesFrom(older: OlderVersion, newer: ProseMirrorNode): VersionChange[] {
  const { options } = older;
  const before = older.blocks;
  // The newer version's own readings are kept apart, so the older one's stay its own.
  const readings = new Map(older.readings);
  const after = collectVersionBlocks(newer, options.suggestions, readings);
  pairUnmatchedBlocks(before, after);
  const olderByKey = older.byKey;
  const newerByKey = new Map(after.map((block) => [block.key, block]));
  const kept = keptInOrder(
    before.filter((block) => newerByKey.has(block.key)).map((block) => block.key),
    after.filter((block) => olderByKey.has(block.key)).map((block) => block.key),
  );
  const tables = wholeTables(before, after);
  const moved = (block: VersionBlock) => olderByKey.has(block.key) && !kept.has(block.key);
  const rows = rowsMovedWhole(
    after.filter((block) => !block.note),
    moved,
  );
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
    const row = change?.kind === 'move' ? rows.get(block.table?.row ?? -1) : undefined;
    if (change) changes.push(row === undefined ? change : { ...change, countsWith: row });
  }
  const last = after.findLast((block) => block.note === undefined);
  const versions = { older: older.doc, newer };
  changes.push(
    ...deletionsOf(before, { versions, newerByKey, last, tables: tables.deleted }),
    ...compareVersionSettings(older.doc, newer),
  );
  return changes.sort((a, b) => placeOfVersionChange(a) - placeOfVersionChange(b));
}
