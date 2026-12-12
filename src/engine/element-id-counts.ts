// How many elements hold each element id, kept as a document changes: a change is read only where
// it replaced something, so typing and most edits never walk the document (DOCE-EDITING-1.9).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  AttrStep,
  RemoveMarkStep,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
} from 'prosemirror-transform';
import { ELEMENT_ID_PATTERN } from '../model/element-id.js';
import { getRegionKind, isStructureNode } from '../model/index.js';
import { changedRanges, stepSpan } from '../utils/changed-ranges.js';
import { isString, requireDefined } from '../utils/value-guards.js';

// The regions the pagination draws from the template and the footnotes, which hold no stored
// elements; sections, pages and the content are structure around the elements.
export const isDrawnRegion = (node: ProseMirrorNode) => {
  const kind = getRegionKind(node);
  return kind !== null && kind !== 'content';
};

/** Whether a node is a stored element, which an element id names. */
export const isStoredElement = (node: ProseMirrorNode) =>
  !isStructureNode(node) && node.type.spec.unstored !== true;

/** A node's valid element id, or null. */
export function validId(node: ProseMirrorNode): string | null {
  const id: unknown = node.attrs.dataId;
  return isString(id) && ELEMENT_ID_PATTERN.test(id) ? id : null;
}

/**
 * Calls `visit` for each stored element of a document in order: every node an element id names,
 * and not the page chrome or the structure around the elements.
 */
export function forEachStoredElement(
  doc: ProseMirrorNode,
  visit: (node: ProseMirrorNode, pos: number) => void,
): void {
  doc.descendants((node, pos) => {
    if (node.isText || isDrawnRegion(node)) return false;
    if (isStoredElement(node)) visit(node, pos);
    return true;
  });
}

/**
 * Calls `visit` for each outermost stored element reaching into `from` to `to`, or holding `from`
 * when the range is empty, with its position; the structure around the elements is passed
 * through. An element that only touches the range is not visited.
 */
function forEachOutermostElement(
  doc: ProseMirrorNode,
  range: { readonly from: number; readonly to: number },
  visit: (node: ProseMirrorNode, pos: number) => void,
): void {
  const from = Math.max(0, range.from);
  const to = Math.min(doc.content.size, Math.max(range.to, from));
  if (from > to) return;
  // A change entirely inside a cell only touches blocks in that cell. Reading the
  // whole table both rescans unrelated rows on Enter and treats untouched ids as copies.
  const $from = doc.resolve(from);
  const shared = $from.sharedDepth(to);
  let container = doc;
  let start = 0;
  for (let depth = 1; depth <= shared; depth += 1) {
    const parent = $from.node(depth);
    if (isDrawnRegion(parent)) return;
    const role: unknown = parent.type.spec.tableRole;
    if (role === 'cell' || role === 'header_cell') {
      container = parent;
      start = $from.start(depth);
    }
  }
  container.nodesBetween(from - start, to - start, (node, pos) => {
    if (node.isText || isDrawnRegion(node)) return false;
    if (!isStoredElement(node)) return true;
    visit(node, start + pos);
    return false;
  });
}

// The outermost elements a run of transactions' local edits changed, in the document after them,
// in order, each once.
export function changedElements(
  doc: ProseMirrorNode,
  transactions: readonly Transaction[],
  steps: ReadonlySet<Step>,
) {
  const ranges = changedRanges(transactions, (step) => (steps.has(step) ? stepSpan(step) : []));
  const found = new Map<number, ProseMirrorNode>();
  for (const range of ranges)
    forEachOutermostElement(doc, range, (node, pos) => found.set(pos, node));
  // A separate step can touch a table that already contains one of the changed blocks.
  const outer = [];
  let end = 0;
  for (const [pos, node] of [...found].sort(([a], [b]) => a - b)) {
    if (pos < end) continue;
    outer.push({ node, pos });
    end = pos + node.nodeSize;
  }
  return outer;
}

// The valid ids an element and the elements inside it hold.
function idsWithin(node: ProseMirrorNode, add: (id: string) => void): void {
  const own = validId(node);
  if (own) add(own);
  node.descendants((child) => {
    if (child.isText || isDrawnRegion(child)) return false;
    const id = isStoredElement(child) ? validId(child) : null;
    if (id) add(id);
    return true;
  });
}

// Merged into a fresh base once the changes since grow past this, so a lookup reads two maps.
const MAX_CHANGES = 512;

/** How many elements hold each valid id of a document, unchanged once made. */
export interface ElementIdCounts {
  readonly base: ReadonlyMap<string, number>;
  /** The counts changed since `base` was made, read first. */
  readonly changes: ReadonlyMap<string, number>;
}

/** The counts of a whole document, in one walk. */
export function countElementIds(doc: ProseMirrorNode): ElementIdCounts {
  const counts = new Map<string, number>();
  forEachStoredElement(doc, (node) => {
    const id = validId(node);
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  });
  return { base: counts, changes: new Map() };
}

/** How many elements hold an id. */
export const countOf = (counts: ElementIdCounts, id: string): number =>
  counts.changes.get(id) ?? counts.base.get(id) ?? 0;

/** The counts after a change: what each of its steps replaced read again. */
export function countsAfter(counts: ElementIdCounts, tr: Transaction): ElementIdCounts {
  // Copied at the first id a change moves: typing moves none.
  let changes: Map<string, number> | null = null;
  for (let index = 0; index < tr.steps.length; index += 1) {
    const step = requireDefined(tr.steps[index], 'tr.steps[index]');
    const before = requireDefined(tr.docs[index], 'tr.docs[index]');
    if (keepsIds(step, before)) continue;
    const { removed, added } = replacedElements(step, before, tr.docs[index + 1] ?? tr.doc);
    const moved: Map<string, number> = changes ?? new Map(counts.changes);
    const adjust = (by: number) => (id: string) =>
      moved.set(id, (moved.get(id) ?? counts.base.get(id) ?? 0) + by);
    for (const node of removed) idsWithin(node, adjust(-1));
    for (const node of added) idsWithin(node, adjust(1));
    changes = moved;
  }
  if (!changes) return counts;
  if (changes.size <= MAX_CHANGES) return { base: counts.base, changes };
  const merged = new Map(counts.base);
  for (const [id, count] of changes) merged.set(id, count);
  return { base: merged, changes: new Map() };
}

// The range a step replaced, from the start of the first part to the end of the last, before it;
// an attribute step's node.
function replacedRange(step: Step): { from: number; to: number } | null {
  if (step instanceof AttrStep) return { from: step.pos, to: step.pos + 1 };
  let from = Infinity;
  let to = -Infinity;
  step.getMap().forEach((oldStart, oldEnd) => {
    from = Math.min(from, oldStart);
    to = Math.max(to, oldEnd);
  });
  return from <= to ? { from, to } : null;
}

// The outermost elements of `doc` reaching into a range, and the range they span with it.
function outermostIn(doc: ProseMirrorNode, range: { from: number; to: number }) {
  const nodes: ProseMirrorNode[] = [];
  let { from, to } = range;
  forEachOutermostElement(doc, range, (node, pos) => {
    nodes.push(node);
    from = Math.min(from, pos);
    to = Math.max(to, pos + node.nodeSize);
  });
  return { nodes, from, to };
}

// The outermost elements a step replaced, before it, and those standing in their place after it.
// Each side's elements span the same part of the document, so a wrap that puts a new list around
// paragraphs the step's own range only touches reads every one of them on both sides.
function replacedElements(step: Step, before: ProseMirrorNode, after: ProseMirrorNode) {
  const map = step.getMap();
  const back = map.invert();
  let range = replacedRange(step);
  if (!range) return { removed: [], added: [] };
  for (;;) {
    const removed = outermostIn(before, range);
    const added = outermostIn(after, {
      from: map.map(removed.from, -1),
      to: map.map(removed.to, 1),
    });
    const from = back.map(added.from, -1);
    const to = back.map(added.to, 1);
    if (from >= removed.from && to <= removed.to) {
      return { removed: removed.nodes, added: added.nodes };
    }
    range = { from: Math.min(from, removed.from), to: Math.max(to, removed.to) };
  }
}

// Whether a step leaves every element id as it was: a mark's, or a replacement of text by text
// inside one text block that holds no inline element there, as typing makes.
function keepsIds(step: Step, before: ProseMirrorNode): boolean {
  if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return true;
  if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep)) {
    return !(step instanceof AttrStep);
  }
  if (step instanceof ReplaceAroundStep) return false;
  const { slice } = step;
  if (slice.openStart > 0 || slice.openEnd > 0) return false;
  let text = true;
  slice.content.forEach((node) => {
    text &&= node.isText;
  });
  if (!text) return false;
  const $from = before.resolve(step.from);
  if (!$from.parent.isTextblock || step.to > $from.end()) return false;
  let atoms = false;
  before.nodesBetween(step.from, step.to, (node) => {
    atoms ||= node.isInline && !node.isText;
    return !atoms;
  });
  return !atoms;
}
