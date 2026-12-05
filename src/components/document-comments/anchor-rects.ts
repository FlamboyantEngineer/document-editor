// Where each annotation's anchor is drawn: the line boxes of the elements that mark it in the
// document, in the annotation layer's content coordinates.

import type { AnnotationRect } from '@flamboyantengineer/ui-components/annotation-layer';
import { isElement } from '../../utils/is-element.js';

/** How an annotation's anchor is found in the document. */
export type AnchorTarget =
  | { readonly kind: 'comment'; readonly id: string }
  | { readonly kind: 'suggestion'; readonly id: string }
  | { readonly kind: 'selection' };

// The elements that mark each comment and suggestion in a layer, found in one pass over it rather
// than one query per annotation, so a document with many threads is measured in one walk.
interface Marking {
  readonly comment: ReadonlyMap<string, Element[]>;
  readonly suggestion: ReadonlyMap<string, Element[]>;
}

function group(
  found: Map<string, Element[]>,
  { elements, name }: { readonly elements: Iterable<Element>; readonly name: string },
) {
  for (const element of elements) {
    const id = element.getAttribute(name);
    if (!id) continue;
    const known = found.get(id);
    if (known) known.push(element);
    else found.set(id, [element]);
  }
  return found;
}
const list = (ids: readonly string[], selector: (id: string) => string) =>
  ids.map(selector).join(', ');

// The selectors of the elements that mark comments and suggestions: all of them, or those of the
// given targets alone, so a few anchors are found without a pass over every mark of the layer.
function markSelectors(only: readonly AnchorTarget[] | undefined) {
  if (!only) {
    return {
      comment: 'mark[data-comment-id]',
      suggestion: 'ins[data-id], del[data-id]',
      split: '[data-suggestion-split-id]',
    };
  }
  const ids = (kind: AnchorTarget['kind']) =>
    only.flatMap((target) =>
      target.kind === kind && target.kind !== 'selection' ? [CSS.escape(target.id)] : [],
    );
  const suggestions = ids('suggestion');
  return {
    comment: list(ids('comment'), (id) => `mark[data-comment-id="${id}"]`),
    suggestion: list(suggestions, (id) => `ins[data-id="${id}"], del[data-id="${id}"]`),
    split: list(suggestions, (id) => `[data-suggestion-split-id="${id}"]`),
  };
}

const marked = (layer: HTMLElement, selector: string): Iterable<Element> =>
  selector ? layer.querySelectorAll(selector) : [];

function markingOf(layer: HTMLElement, only?: readonly AnchorTarget[]): Marking {
  const selectors = markSelectors(only);
  return {
    comment: group(new Map(), {
      elements: marked(layer, selectors.comment),
      name: 'data-comment-id',
    }),
    suggestion: group(
      group(new Map(), { elements: marked(layer, selectors.suggestion), name: 'data-id' }),
      { elements: marked(layer, selectors.split), name: 'data-suggestion-split-id' },
    ),
  };
}

const elementsOf = (marking: Marking, target: AnchorTarget): readonly Element[] =>
  target.kind === 'selection' ? [] : (marking[target.kind].get(target.id) ?? []);

// The element an anchor starts in: its first marking element, else the selection's start.
function anchorElement(layer: HTMLElement, marking: Marking, target: AnchorTarget): Element | null {
  if (target.kind !== 'selection') return elementsOf(marking, target)[0] ?? null;
  const selection = layer.ownerDocument.getSelection();
  if (!selection?.rangeCount) return null;
  const { startContainer } = selection.getRangeAt(0);
  if (!layer.contains(startContainer)) return null;
  return isElement(startContainer) ? startContainer : startContainer.parentElement;
}

/** The space between a page's edge and the cards beside it, in pixels, unless the host sets one. */
const DEFAULT_CARD_GAP = 20;

// The class of the margin of cards, a child of the annotation layer.
const MARGIN_CLASS = 'de-document-comments__margin';

/** The layer's margin of cards, if it has one. */
export const marginOf = (layer: HTMLElement): Element | null =>
  layer.querySelector(`:scope > .${MARGIN_CLASS}`);

/** The layer's own scale, when an ancestor scales it: the cards move in the layer's pixels. */
export function layerScale(layer: HTMLElement): number {
  return (layer.offsetWidth && layer.getBoundingClientRect().width / layer.offsetWidth) || 1;
}

/**
 * How far each card moves across from the margin's start to sit beside the page its anchor is on,
 * `gap` pixels from the page's end edge, by annotation key: pages of another size or
 * orientation have their own edge. A card whose anchor is on no page does not move.
 */
function measureCardOffsets(
  layer: HTMLElement,
  targets: ReadonlyMap<string, AnchorTarget>,
  { marking, gap }: { marking: Marking; gap: number },
): Map<string, number> {
  const offsets = new Map<string, number>();
  const margin = marginOf(layer);
  if (!margin) return offsets;
  const scale = layerScale(layer);
  const start = margin.getBoundingClientRect().left;
  for (const [key, target] of targets) {
    const page = anchorElement(layer, marking, target)?.closest('.pm-page');
    if (!page) continue;
    offsets.set(key, Math.round((page.getBoundingClientRect().right - start) / scale) + gap);
  }
  return offsets;
}

/** Whether two sets of card offsets are the same. */
export function isSameOffsets(
  a: ReadonlyMap<string, number>,
  b: ReadonlyMap<string, number>,
): boolean {
  return a.size === b.size && [...a].every(([key, offset]) => b.get(key) === offset);
}

// The start of the selection inside the layer, as a line-high rectangle with no width.
function selectionBoxes(layer: HTMLElement): DOMRect[] {
  const selection = layer.ownerDocument.getSelection();
  if (!selection?.rangeCount) return [];
  const range = selection.getRangeAt(0);
  if (range.collapsed || !layer.contains(range.startContainer)) return [];
  const [first] = range.getClientRects();
  return first ? [new DOMRect(first.left, first.top, 0, first.height)] : [];
}

// Where an anchor the markup hides would start, such as a deletion shown with change bars or no
// markup: a line-high box with no width there, so its card or marker stays by its line.
function hiddenBoxes(element: Element): DOMRect[] {
  const range = element.ownerDocument.createRange();
  range.setStartBefore(element);
  range.collapse(true);
  const [at] = range.getClientRects();
  if (at && at.height > 0) return [new DOMRect(at.left, at.top, 0, at.height)];
  const [line] = element.parentElement?.getClientRects() ?? [];
  return line ? [new DOMRect(line.left, line.top, 0, line.height)] : [];
}

// The line boxes of a target's marking elements, or where they would start while all are hidden.
function markingBoxes(elements: readonly Element[]): DOMRect[] {
  const boxes = elements.flatMap((element) => [...element.getClientRects()]);
  const [first] = elements;
  return boxes.length === 0 && first ? hiddenBoxes(first) : boxes;
}

/**
 * Measures each target's anchor inside a layer, by annotation key; a missing anchor has none, and
 * one the markup hides has a box where it would start. The
 * marking elements are found in one pass over the layer, however many targets there are.
 */
function measureAnchors(
  layer: HTMLElement,
  targets: ReadonlyMap<string, AnchorTarget>,
  marking: Marking,
): Map<string, AnnotationRect[]> {
  const toLayer = layerFrame(layer);
  const measured = new Map<string, AnnotationRect[]>();
  for (const [key, target] of targets) {
    const boxes =
      target.kind === 'selection'
        ? selectionBoxes(layer)
        : markingBoxes(elementsOf(marking, target));
    measured.set(key, boxes.map(toLayer));
  }
  return measured;
}

/** What one pass measures in a layer: each anchor's rectangles and each card's offset. */
export interface LayerMeasurement {
  readonly rects: ReadonlyMap<string, readonly AnnotationRect[]>;
  readonly offsets: ReadonlyMap<string, number>;
}

/**
 * Measures each target's anchor inside a layer, and how far its card moves across to sit beside
 * the anchor's page (`gap` from its end edge, `DEFAULT_CARD_GAP` unless given), by annotation key; a missing anchor has no
 * rectangles and its card does not move. The marking elements are found in one pass over the
 * layer, however many targets there are.
 */
export function measureLayer(
  layer: HTMLElement,
  targets: ReadonlyMap<string, AnchorTarget>,
  gap = DEFAULT_CARD_GAP,
): LayerMeasurement {
  return measureTargets(layer, targets, { gap, only: undefined });
}

/**
 * Measures the given targets alone, as `measureLayer` does, finding only their marking elements:
 * what a change that can have moved a few anchors measures again (DOCE-COMMENTS-3.7).
 */
export function measureSome(
  layer: HTMLElement,
  targets: ReadonlyMap<string, AnchorTarget>,
  gap = DEFAULT_CARD_GAP,
): LayerMeasurement {
  return measureTargets(layer, targets, { gap, only: [...targets.values()] });
}

function measureTargets(
  layer: HTMLElement,
  targets: ReadonlyMap<string, AnchorTarget>,
  { gap, only }: { gap: number; only: readonly AnchorTarget[] | undefined },
): LayerMeasurement {
  const marking = markingOf(layer, only);
  return {
    rects: measureAnchors(layer, targets, marking),
    offsets: measureCardOffsets(layer, targets, { marking, gap }),
  };
}

/** Whether two lists of rectangles are the same. */
export function isSameRects(a: readonly AnnotationRect[], b: readonly AnnotationRect[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (rect, index) =>
        rect.top === b[index]?.top &&
        rect.left === b[index].left &&
        rect.width === b[index].width &&
        rect.height === b[index].height,
    )
  );
}

/** Maps boxes of the page into the layer's content coordinates, from where the layer is now. */
export function layerFrame(layer: HTMLElement): (box: DOMRect) => AnnotationRect {
  const frame = layer.getBoundingClientRect();
  const left = frame.left + layer.clientLeft - layer.scrollLeft;
  const top = frame.top + layer.clientTop - layer.scrollTop;
  return (box) => ({
    top: box.top - top,
    left: box.left - left,
    width: box.width,
    height: box.height,
  });
}
