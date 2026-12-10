// A version's blocks in reading order, as a comparison reads them: text blocks and leaf blocks,
// each with its identity, its parts (a block split across pages is one), how it reads and the
// containers it sits in, with the version's suggestions rejected, or accepted when asked.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { getRegionKind } from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { breakOf } from './suggested-breaks.js';
import {
  type CompareSuggestions,
  containersOf,
  type ContainersRead,
  formatOf,
  type FormatRun,
  joinedRuns,
  joinedTargets,
  readVersionBlock,
  type VersionBlockReading,
} from './version-blocks.js';
import {
  footnoteKey,
  footnoteOfEntry,
  isFootnoteArea,
  leftOutFootnotes,
  readFootnoteTexts,
} from './version-footnotes.js';
import { tableOf, type VersionTable } from './version-tables.js';

/** A block of a version: its identity, its parts, how it reads and the containers it sits in. */
export interface VersionBlock extends VersionBlockReading {
  key: string;
  readonly id: string | null;
  /** Its node type's name. */
  readonly type: string;
  readonly parts: { from: number; to: number }[];
  text: string;
  readonly positions: number[];
  authored: string;
  generated: string;
  content: string;
  links: string;
  references: string;
  format: string;
  runs: readonly FormatRun[];
  /** For a footnote's entry: its footnote's id. */
  readonly note?: string | undefined;
  /** The text of the footnote of each object character of its text (`readFootnoteTexts`). */
  objectNotes?: readonly (string | null)[];
  /** The number of the footnote of each object character of its text (`readFootnoteTexts`). */
  objectNumbers?: readonly (number | null)[];
  /** Its containers, outermost first, by kind and what they hold. */
  readonly container: string;
  /** Its containers' presentation, outermost first. */
  readonly containerFormat: string;
  /** The element id of the innermost container that has one (`containersOf`). */
  readonly parent: string | null;
  /** The outermost table it is in, with its caption, if that table has an id. */
  readonly table: VersionTable | null;
}

// The regions drawn around the document's content, which no version holds; a footnote area holds
// the footnotes' entries.
export const isPageChrome = (node: ProseMirrorNode) => {
  const kind = getRegionKind(node);
  return kind !== null && kind !== 'content' && kind !== 'footnotes';
};

// A block's formatting without its runs' lengths, which change with its text.
export const withoutLengths = (format: string) => format.replaceAll(/\|\d+:/g, '|');

// What a block without an id is known by: a footnote's entry by its footnote, another block by its
// container, its formatting and its text.
const keyWithoutId = (
  read: VersionBlockReading,
  { parent, note }: { parent: string | null; note: string | undefined },
) =>
  note === undefined
    ? `${parent ?? ''}#${withoutLengths(read.format)}#${read.authored}`
    : footnoteKey(note);

// A later part of a split block: its text and positions join the first part's.
function joinPart(
  block: VersionBlock,
  read: VersionBlockReading,
  part: { from: number; to: number },
) {
  block.parts.push(part);
  block.text += read.text;
  block.authored += read.authored;
  block.generated += read.generated;
  block.positions.push(...read.positions);
  block.objects.push(...read.objects);
  block.objectValues.push(...read.objectValues);
  block.objectNodes.push(...read.objectNodes);
}

// The element ids of the blocks a suggested split replaces, by the split's suggestion id: with the
// split accepted, its first half takes the id, as accepting it does (`keepSuggestedBlock`).
function splitIdentities(suggestions: CompareSuggestions) {
  const replaced = new Map<string, string | null>();
  return {
    /** Whether the reading leaves a block suggested whole out, with all it holds. */
    leavesOut(node: ProseMirrorNode): boolean {
      const kind: unknown = node.attrs.suggestionSplitKind;
      const left = kind === (suggestions === 'rejected' ? 'insertion' : 'deletion');
      if (left && kind === 'deletion') {
        const { dataId, suggestionSplitId: split } = node.attrs;
        if (isString(split) && !replaced.has(split))
          replaced.set(split, isString(dataId) ? dataId : null);
      }
      return left;
    },
    /** A block's element id, the one of the block it replaces for a split's first half. */
    idOf(node: ProseMirrorNode): string | null {
      const { dataId, suggestionSplitKind: kind, suggestionSplitId: split } = node.attrs;
      const own = isString(dataId) ? dataId : null;
      if (kind !== 'insertion' || !isString(split) || !replaced.has(split)) return own;
      const original = replaced.get(split) ?? null;
      replaced.delete(split);
      return original ?? own;
    },
  };
}

// Whether a block's suggested paragraph break goes in the reading: one added, read rejected, or
// one taken away, read accepted. The block then joins the block before it.
function breakTakenBack(node: ProseMirrorNode, suggestions: CompareSuggestions): boolean {
  const pending = breakOf(node);
  return Boolean(pending && (pending.change === 'insert') === (suggestions === 'rejected'));
}

// How a block joins the last block read, or null when it does not: as a later part of the same
// block laid out across pages, or as a block whose suggested break the reading takes back.
function joiningOf(
  last: VersionBlock,
  node: ProseMirrorNode,
  { id, suggestions }: { id: string | null; suggestions: CompareSuggestions },
) {
  if (id && last.id === id && node.attrs.splitPartIndex !== null) return joinPart;
  return breakTakenBack(node, suggestions) ? joinTakenBreak : null;
}

// Joins a block into the block before it, text and format.
function joinTakenBreak(
  last: VersionBlock,
  read: VersionBlockReading,
  part: { from: number; to: number },
) {
  joinPart(last, read, part);
  last.content += read.inlineContent;
  last.links = joinedTargets(last.links, read.links);
  last.references = joinedTargets(last.references, read.references);
  last.runs = joinedRuns(last.runs, read.runs);
  last.format = formatOf(last.presentation, last.runs);
}

/** A block's reading, and the position and generated containers it was read with. */
interface KeptReading {
  readonly pos: number;
  readonly generated: boolean;
  readonly reading: VersionBlockReading;
}

/**
 * The readings of a version's blocks by node, which a comparison with a newer version of the same
 * state takes for the blocks both share: ProseMirror keeps an unchanged node the same object.
 */
export type VersionReadings = Map<ProseMirrorNode, KeptReading>;

// A block's reading, taken from an older version's when the node is the same object read in the
// same containers, its positions moved to where it is now.
function readingOf(
  node: ProseMirrorNode,
  {
    pos,
    suggestions,
    generated,
  }: { pos: number; suggestions: CompareSuggestions; generated: boolean },
  readings: VersionReadings,
): VersionBlockReading {
  const kept = readings.get(node);
  if (kept?.generated === generated) {
    const moved = pos - kept.pos;
    const positions = kept.reading.positions.map((at) => at + moved);
    return moved === 0 ? kept.reading : { ...kept.reading, positions };
  }
  const reading = readVersionBlock(node, { pos, suggestions, generated });
  readings.set(node, { pos, generated, reading });
  return reading;
}

// A block of its own reading: joining a later part adds to its lists, which the reading kept for
// a newer version must not see.
const ownBlock = (read: VersionBlockReading) => ({
  ...read,
  positions: [...read.positions],
  objects: [...read.objects],
  objectValues: [...read.objectValues],
  objectNodes: [...read.objectNodes],
});

// Whether a block is the entry of a footnote the reading leaves out.
const leftOutEntry = (node: ProseMirrorNode, leftOut: ReadonlySet<string>) =>
  leftOut.has(footnoteOfEntry(node) ?? '');

/**
 * A version's blocks in reading order: text blocks and leaf blocks, split parts joined, with their
 * suggestions rejected unless they are to count as accepted. Each block's reading is kept in
 * `readings`, and taken from there for a node an older version read the same way, so the blocks
 * two versions share are not read twice.
 */
export function collectVersionBlocks(
  doc: ProseMirrorNode,
  suggestions: CompareSuggestions = 'rejected',
  readings: VersionReadings = new Map(),
): VersionBlock[] {
  const blocks: VersionBlock[] = [];
  const seen = new Map<string, number>();
  const splits = splitIdentities(suggestions);
  const containers: ContainersRead = new Map();
  const leftOut = leftOutFootnotes(doc, suggestions);
  doc.descendants((node, pos) => {
    if (isPageChrome(node)) return false;
    // A block suggested whole, such as a table, or a block a split replaces, goes with all it holds.
    if (splits.leavesOut(node)) return false;
    const id = splits.idOf(node);
    if (isFootnoteArea(node)) return true;
    if (!node.isBlock || !(node.isTextblock || node.isAtom)) return true;
    const $pos = doc.resolve(pos);
    const { container, containerFormat, generated, parent } = containersOf(
      $pos,
      suggestions,
      containers,
    );
    const table = tableOf($pos);
    const read = readingOf(node, { pos, suggestions, generated }, readings);
    const part = { from: pos, to: pos + node.nodeSize };
    const last = blocks.at(-1);
    const joining = last ? joiningOf(last, node, { id, suggestions }) : null;
    if (last && joining) {
      joining(last, read, part);
      return false;
    }
    // An entry goes with its markers, which the reading leaves out.
    if (leftOutEntry(node, leftOut)) return false;
    const note = footnoteOfEntry(node) ?? undefined;
    const base = id ?? keyWithoutId(read, { parent, note });
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const key = count ? `${base}#${String(count)}` : base;
    const type = node.type.name;
    const parts = [part];
    const own = ownBlock(read);
    blocks.push({ ...own, key, id, type, parts, container, containerFormat, parent, note, table });
    return false;
  });
  readFootnoteTexts(blocks);
  return blocks;
}
