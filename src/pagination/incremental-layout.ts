// Lays a section's blocks out on pages again after a change, reusing what the change cannot reach:
// the pages before the first changed block, kept as they were, and, once a page after the change
// starts at the same unchanged block, in the same state, as a page did before, whatever its index,
// every page from there, each with the header and footer its new index has. A section whose blocks and inputs are all as they were reuses every page.

import type { LayoutBlock } from '../model/index.js';
import { headingLevel } from '../model/pagination/breaks.js';
import { isMeasuredContinuation } from '../model/pagination/split-progress.js';
import { isFields, isObject } from '../utils/value-guards.js';

/** A page laid out, with where it started, so a later layout can reuse it or start from it. */
interface PageRecord<Kept> {
  readonly blocks: readonly LayoutBlock[];
  /** The index of the first of the section's blocks it holds whole or from its start. */
  readonly start: number;
  /** The fragments of an earlier block it started with, left by a split. */
  readonly head: readonly LayoutBlock[];
  /** The caller's state before it, such as which footnotes earlier pages showed. */
  readonly state: string;
  /** The room its measured header and footer take. */
  readonly geometry: string;
  /** What the caller read from it, given back when it is reused. */
  readonly kept: Kept;
}

/** A section as it was laid out, for the next layout of it. */
export interface SectionLayout<Kept = unknown> {
  /** What else its pages depended on besides its blocks, such as its page height. */
  readonly key: string;
  readonly blocks: readonly LayoutBlock[];
  readonly pages: readonly PageRecord<Kept>[];
}

/** How a section is laid out page by page, and what it was before. */
interface IncrementalSection<Kept> {
  readonly blocks: readonly LayoutBlock[];
  /** What else its pages depend on; a different key lays every page out again. */
  readonly key: string;
  readonly previous?: SectionLayout<Kept> | undefined;
  /** Lays one page out from the front of the queue, removing what it places. */
  readonly next: (queue: LayoutBlock[], pageIndex: number) => LayoutBlock[];
  /** The caller's state before the next page, which a reused page must start in. */
  readonly state: () => string;
  /** The measured header and footer on a page of a given index. */
  readonly geometry?: (index: number) => string;
  /**
   * Tells the caller of each page, laid out or reused, in order, with what it read from the page
   * when it was laid out, if reused; what it returns is kept with the page.
   */
  readonly page: (blocks: readonly LayoutBlock[], kept: Kept | undefined) => Kept;
}

/** A section laid out: its pages, the record for its next layout, and how many pages were new. */
export interface IncrementalResult<Kept> {
  readonly pages: readonly (readonly LayoutBlock[])[];
  readonly layout: SectionLayout<Kept>;
  readonly pagesLaidOut: number;
}

// The first index where two block lists differ, and how many blocks they end with alike.
function changedRange(before: readonly LayoutBlock[], after: readonly LayoutBlock[]) {
  const shorter = Math.min(before.length, after.length);
  let first = 0;
  while (first < shorter && before[first] === after[first]) first += 1;
  let same = 0;
  while (
    same < shorter - first &&
    before[before.length - 1 - same] === after[after.length - 1 - same]
  ) {
    same += 1;
  }
  return { first, same };
}

// The end of what a page that leaves `end` at the front of the queue read: that block, and the
// headings from there with the block they keep with, which decide whether a heading moves on. A
// page that left nothing read the section's end, past its last block.
function readsThrough(blocks: readonly LayoutBlock[], end: number): number {
  let index = end;
  while (index < blocks.length && headingLevel(blocks[index]?.node) !== null) index += 1;
  return index + 1;
}

// Where the queue stands among the section's blocks: the fragments at its front, and the index of
// the first block still whole in it.
function queueStart(queue: readonly LayoutBlock[], blocks: readonly LayoutBlock[]) {
  let fragments = 0;
  while (
    fragments < queue.length &&
    queue[fragments] !== blocks[blocks.length - (queue.length - fragments)]
  ) {
    fragments += 1;
  }
  return { head: queue.slice(0, fragments), start: blocks.length - (queue.length - fragments) };
}

// The pages a new layout keeps from the start: those that read no changed block.
function keptPrefix(previous: SectionLayout<unknown>, first: number): number {
  const { pages, blocks } = previous;
  let kept = 0;
  while (kept < pages.length) {
    const end = pages[kept + 1]?.start ?? blocks.length;
    if (readsThrough(blocks, end) > first) break;
    kept += 1;
  }
  return kept;
}

// Where a new layout starts: the pages it keeps from the previous one, the queue after them, and
// where the blocks the change left alike at the end start, in the new blocks and from the old.
function resume<Kept>(previous: SectionLayout<Kept> | undefined, blocks: readonly LayoutBlock[]) {
  if (!previous) return { kept: [], queue: [...blocks], shift: 0, suffixFrom: blocks.length };
  const range = changedRange(previous.blocks, blocks);
  const unchanged = range.first === blocks.length && blocks.length === previous.blocks.length;
  const kept = keptPrefix(previous, unchanged ? Number.POSITIVE_INFINITY : range.first);
  const from = previous.pages[kept];
  return {
    kept: previous.pages.slice(0, kept),
    queue: from ? [...from.head, ...blocks.slice(from.start)] : [],
    shift: blocks.length - previous.blocks.length,
    suffixFrom: blocks.length - range.same,
  };
}

/** The old pages, and those a page laid out after the change may meet, by where they start. */
interface OldPages<Kept> {
  readonly pages: readonly PageRecord<Kept>[];
  readonly starts: ReadonlyMap<number | string, readonly number[]>;
  /** First mismatching old page at each index shift last checked, or the end if all matched. */
  readonly geometryChecked: Map<number, number>;
}

// Pages within one long block share a start index. Its remaining height distinguishes the
// usual split tails; sameHead still checks every candidate’s complete text and height.
function startKey(start: number, head: readonly LayoutBlock[]): number | string {
  const first = head[0];
  return first ? `${String(start)}/${String(first.height)}` : start;
}

// The old pages that start at a block the change left alike, whole or with fragments of the alike
// block before it, by where that block now is, so a page laid out after the change can meet one
// whatever its index.
function oldStarts<Kept>(
  previous: SectionLayout<Kept> | undefined,
  place: { readonly shift: number; readonly suffixFrom: number },
): OldPages<Kept> {
  const starts = new Map<number | string, number[]>();
  previous?.pages.forEach((old, index) => {
    const start = old.start + place.shift;
    const from = old.head.length ? start - 1 : start;
    if (from < place.suffixFrom) return;
    const key = startKey(start, old.head);
    const found = starts.get(key);
    if (found) found.push(index);
    else starts.set(key, [index]);
  });
  return { pages: previous?.pages ?? [], starts, geometryChecked: new Map() };
}

// Split measurements are records of numeric geometry, child arrays and the text measurer itself.
// Shared measurements and line tables need no walk. Different functions or non-record objects
// cannot be assumed to produce the same split.
function sameMeasurement<V>(a: V, b: V): boolean {
  if (a === b) return true;
  if (!isObject(a) || !isObject(b)) return false;
  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((value, i) => sameMeasurement(value, b[i]))
    );
  }
  if (
    Object.getPrototypeOf(a) !== Object.prototype ||
    Object.getPrototypeOf(b) !== Object.prototype ||
    !isFields(a) ||
    !isFields(b)
  )
    return false;
  // A container's continued child is the host fragment itself. Its source cursor can be
  // private to the splitter, so equal enumerable fields do not establish the same position.
  if (a.continued !== b.continued) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameMeasurement(a[key], b[key]))
  );
}

// Whether two pages start with the same fragments: the same parts of the same block, which its
// split gives alike.
function sameHead(old: readonly LayoutBlock[], next: readonly LayoutBlock[]): boolean {
  return (
    old.length === next.length &&
    old.every((part, index) => {
      const other = next[index];
      if (part === other) return true;
      if (!other || !isMeasuredContinuation(part) || !isMeasuredContinuation(other)) return false;
      return (
        part.height === other.height &&
        part.marginTop === other.marginTop &&
        part.marginBottom === other.marginBottom &&
        Boolean(part.breakBefore) === Boolean(other.breakBefore) &&
        part.node.eq(other.node) &&
        sameMeasurement(part.fittedFigures, other.fittedFigures) &&
        sameMeasurement(part.measurement, other.measurement)
      );
    })
  );
}

interface PageGeometry {
  readonly index: number;
  readonly geometry: (index: number) => string;
}

// For the same shift, candidates advance in old page order: they fail at the previous mismatch
// until they pass it, after which only the rest needs a check.
function sameSuffixGeometry<Kept>(old: OldPages<Kept>, from: number, at: PageGeometry): boolean {
  const { pages, geometryChecked } = old;
  const shift = at.index - from;
  let end = geometryChecked.get(shift) ?? -1;
  if (end < from) {
    end = from;
    while (end < pages.length && pages[end]?.geometry === at.geometry(end + shift)) end += 1;
    geometryChecked.set(shift, end);
  }
  return end === pages.length;
}

// The old pages from the one a page about to be laid out meets: one that started at the same
// block, in the blocks the change left alike, with the same fragments before it, in the same state,
// and every one from there with the header and footer it would have at its new index, so each is
// the page a layout from there gives. None when it meets no old page.
function meetsOld<Kept>(
  old: OldPages<Kept>,
  next: { readonly head: readonly LayoutBlock[]; readonly start: number; readonly state: string },
  at: PageGeometry,
): readonly PageRecord<Kept>[] | null {
  const { starts, pages } = old;
  const from = starts.get(startKey(next.start, next.head))?.find((index) => {
    const page = pages[index];
    return page !== undefined && page.state === next.state && sameHead(page.head, next.head);
  });
  return from !== undefined && sameSuffixGeometry(old, from, at) ? pages.slice(from) : null;
}

/** Lays a section out, reusing the pages of its previous layout that the change leaves alike. */
export function layoutSectionIncrementally<Kept>(
  section: IncrementalSection<Kept>,
): IncrementalResult<Kept> {
  const { blocks, key } = section;
  const { previous: before } = section;
  const geometry = (index: number) => section.geometry?.(index) ?? '';
  const matches =
    before?.key === key &&
    before.pages[0]?.state === section.state() &&
    before.pages.every((record, index) => record.geometry === geometry(index));
  const previous = matches ? before : undefined;
  const records: PageRecord<Kept>[] = [];
  const reuse = (record: PageRecord<Kept>, start: number) => {
    records.push({ ...record, start, kept: section.page(record.blocks, record.kept) });
  };
  const place = resume(previous, blocks);
  for (const record of place.kept) reuse(record, record.start);
  const { queue } = place;
  const old = oldStarts(previous, place);
  let laidOut = 0;
  // Even a section without body blocks has a sheet with its header and footer.
  while (queue.length || records.length === 0) {
    const next = { ...queueStart(queue, blocks), state: section.state() };
    const rest = meetsOld(old, next, { index: records.length, geometry });
    if (rest) {
      for (const record of rest) reuse(record, record.start + place.shift);
      break;
    }
    const page = queue.length ? section.next(queue, records.length) : [];
    const kept = section.page(page, undefined);
    records.push({ blocks: page, ...next, geometry: geometry(records.length), kept });
    laidOut += 1;
  }
  return {
    pages: records.map((record) => record.blocks),
    layout: { key, blocks, pages: records },
    pagesLaidOut: laidOut,
  };
}
