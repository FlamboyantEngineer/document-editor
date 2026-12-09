// What a change of the annotation layer's content can have moved, so the margin measures again
// only the anchors it can have moved (DOCE-COMMENTS-3.7): a change inside a block of the pages
// whose height stays the same moves no line outside that block, so only the anchors in it can
// have moved; a block whose height changed moves the lines of its own page alone, while that page
// keeps its height, since lines that move to another page change that page's blocks; any other
// change can have moved them all.

import type { AnnotationRect } from '@flamboyantengineer/ui-components/annotation-layer';
import { isElement } from '../../utils/is-element.js';
import type { AnchorTarget, LayerMeasurement } from './anchor-rects.js';

// A block of a page's content: what typing changes without moving the lines of any other block.
const BLOCK = '.pm-page-content > *';

// A page, whose lines a block of another height moves; a page's own height holds the next pages.
const PAGE = '.pm-page';

// The layer's own output, which moves no anchor: its marks and its margin of cards (the base
// library's hook classes).
const OWN_OUTPUT = '.ui-annotation-layer__marks, .ui-annotation-layer__margin';

/**
 * The blocks of the pages a change touched, and the content of each page whose blocks it added or
 * removed, or `whole` when it can have moved any anchor.
 */
export type ContentChange = 'whole' | ReadonlySet<Element>;

const elementOf = (node: Node): Element | null => (isElement(node) ? node : node.parentElement);

// An attribute set again to the value it had, as the editor does with its own class on each state.
const isUnchanged = (record: MutationRecord, element: Element) =>
  record.type === 'attributes' &&
  record.attributeName !== null &&
  record.oldValue === element.getAttribute(record.attributeName);

// The content of a page, whose blocks the editor adds, removes or replaces in place.
const PAGE_CONTENT = '.pm-page-content';

/**
 * The blocks a set of mutations of the layer's content touched, with the content of a page whose
 * blocks were added, removed or replaced, which moves the lines of that page alone; `whole` when one
 * touched what holds the pages' content (a page, its regions, the pages' list, the layer); null
 * when only the layer's own marks and cards changed, which move no anchor. A node no longer in the
 * document moves nothing itself: its removal is recorded where it was.
 */
export function changedBlocks(records: readonly MutationRecord[]): ContentChange | null {
  const blocks = new Set<Element>();
  let own = true;
  for (const record of records) {
    const element = elementOf(record.target);
    if (!element?.isConnected || element.closest(OWN_OUTPUT) || isUnchanged(record, element)) {
      continue;
    }
    own = false;
    const block =
      element.closest(BLOCK) ??
      (record.type === 'childList' && element.matches(PAGE_CONTENT) ? element : null);
    if (!block) return 'whole';
    blocks.add(block);
  }
  return own ? null : blocks;
}

/**
 * The pages whose content a set of mutations of the layer's content changed, leaving out the
 * layer's own marks and cards and attributes set again to the value they had.
 */
export function pagesTouched(records: readonly MutationRecord[]): Set<Element> {
  const pages = new Set<Element>();
  for (const record of records) {
    const element = elementOf(record.target);
    if (!element?.isConnected || element.closest(OWN_OUTPUT) || isUnchanged(record, element)) {
      continue;
    }
    const page = element.closest(PAGE);
    if (page) pages.add(page);
  }
  return pages;
}

/** Joins two changes: `whole` wins, else the blocks of both. */
export function joinChanges(a: ContentChange, b: ContentChange): ContentChange {
  if (a === 'whole' || b === 'whole') return 'whole';
  return a.size === 0 ? b : new Set([...a, ...b]);
}

/** The block the selection starts in, inside the layer. */
export function selectionBlock(layer: HTMLElement): Element | null {
  const selection = layer.ownerDocument.getSelection();
  const node = selection?.rangeCount ? selection.getRangeAt(0).startContainer : null;
  const element = node && layer.contains(node) ? elementOf(node) : null;
  return element?.closest(BLOCK) ?? null;
}

/** The pages holding the blocks, each once; null when one of them is on no page. */
export function pagesOf(blocks: Iterable<Element | null>): Element[] | null {
  const pages = new Set<Element>();
  for (const block of blocks) {
    const page = block?.closest(PAGE);
    if (!page) return null;
    pages.add(page);
  }
  return [...pages];
}

/**
 * The blocks' heights as last measured, to tell whether a change inside a block moved the lines
 * after it. A block not measured since the last whole measure counts as moved.
 */
export function createBlockHeights() {
  let heights = new WeakMap<Element, number>();
  return {
    /** Whether any of the blocks has another height than last recorded, or none recorded. */
    moved(blocks: Iterable<Element>): boolean {
      for (const block of blocks) {
        if (!block.isConnected || heights.get(block) !== block.getBoundingClientRect().height) {
          return true;
        }
      }
      return false;
    },
    /** Records the blocks' heights now. */
    record(blocks: Iterable<Element | null>) {
      for (const block of blocks) {
        if (block?.isConnected) heights.set(block, block.getBoundingClientRect().height);
      }
    },
    /** Forgets every height, as after a whole measure, which anything may have preceded. */
    clear() {
      heights = new WeakMap();
    },
  };
}

// Whether a rectangle overlaps a box, both in the layer's content coordinates.
const overlaps = (rect: AnnotationRect, box: AnnotationRect) =>
  rect.top <= box.top + box.height &&
  box.top <= rect.top + rect.height &&
  rect.left <= box.left + box.width &&
  box.left <= rect.left + rect.width;

// The ids marked inside a block, by the kind of target each mark marks.
function marksIn(block: Element, found: { comment: Set<string>; suggestion: Set<string> }) {
  for (const mark of block.querySelectorAll('mark[data-comment-id]')) {
    found.comment.add(mark.getAttribute('data-comment-id') ?? '');
  }
  for (const mark of block.querySelectorAll(
    'ins[data-id], del[data-id], [data-suggestion-split-id]',
  )) {
    const id = mark.getAttribute('data-suggestion-split-id') ?? mark.getAttribute('data-id');
    found.suggestion.add(id ?? '');
  }
}

// Whether any of an anchor's rectangles overlaps any of the boxes.
function overlapsAny(
  rects: readonly AnnotationRect[] | undefined,
  boxes: readonly AnnotationRect[],
) {
  if (!rects) return false;
  for (const rect of rects) {
    for (const box of boxes) if (overlaps(rect, box)) return true;
  }
  return false;
}

/**
 * The targets a change inside `blocks` can have moved: those marked inside them now, those whose
 * rectangles were inside them (`boxes`, the blocks in the layer's coordinates) and the selection.
 */
export function targetsIn(
  { blocks, boxes }: { blocks: readonly Element[]; boxes: readonly AnnotationRect[] },
  targets: ReadonlyMap<string, AnchorTarget>,
  rects: LayerMeasurement['rects'],
): Map<string, AnchorTarget> {
  const marked = { comment: new Set<string>(), suggestion: new Set<string>() };
  for (const block of blocks) marksIn(block, marked);
  const moved = new Map<string, AnchorTarget>();
  for (const [key, target] of targets) {
    const inside =
      target.kind === 'selection' ||
      marked[target.kind].has(target.id) ||
      overlapsAny(rects.get(key), boxes);
    if (inside) moved.set(key, target);
  }
  return moved;
}

/** A measurement with the targets measured again put in, keeping the others' entries as they were. */
export function withMeasured(
  found: LayerMeasurement,
  again: LayerMeasurement,
  isSameRects: (a: readonly AnnotationRect[], b: readonly AnnotationRect[]) => boolean,
): LayerMeasurement {
  const rects = new Map(found.rects);
  const offsets = new Map(found.offsets);
  for (const [key, measured] of again.rects) {
    const was = rects.get(key);
    if (!was || !isSameRects(was, measured)) rects.set(key, measured);
  }
  for (const key of again.rects.keys()) {
    const offset = again.offsets.get(key);
    if (offset === undefined) offsets.delete(key);
    else offsets.set(key, offset);
  }
  return { rects, offsets };
}
