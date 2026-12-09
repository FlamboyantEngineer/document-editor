// The anchors' rectangles, the cards' offsets beside their pages and the markers' places: all of
// them measured when the threads listed change and when the layer or its stage resizes; after a
// change of the document, only those it can have moved (DOCE-COMMENTS-3.7); for the markers alone,
// when the stage scrolls sideways. Anchors on pages the browser skips are placed from where they
// were on their page, and those that may have moved there are measured while the browser is idle
// (DOCE-COMMENTS-3.11).

import type { Annotation } from '@flamboyantengineer/ui-components/annotation-layer';
import type { Key } from '@flamboyantengineer/ui-components/core';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isElement } from '../../utils/is-element.js';
import { isFunction } from '../../utils/value-guards.js';
import {
  changedBlocks,
  type ContentChange,
  createBlockHeights,
  joinChanges,
  pagesTouched,
} from './anchor-changes.js';
import { type AnchorPlaces, createAnchorPlaces } from './anchor-places.js';
import {
  type AnchorTarget,
  isSameOffsets,
  isSameRects,
  type LayerMeasurement,
} from './anchor-rects.js';
import type { CommentItem } from './comment-items.js';
import { measureDue } from './margin-pass.js';
import { placeMarkers, scrolledSideways } from './marker-placement.js';
import {
  createIdleQueue,
  measurePending,
  watchDrawnPages,
  widthChanges,
} from './pending-anchors.js';

/** What the margin is measured for. */
interface Measured {
  /**
   * Each anchor's rectangles as its annotation, the same object while they stay the same, so a
   * card's entry draws again only when its own anchor moved.
   */
  readonly annotations: ReadonlyMap<string, Annotation>;
  /** How far each card moves to sit beside its anchor's page. */
  readonly offsets: ReadonlyMap<string, number>;
  /** Where each marker sits: beside its page, inside what the stage shows. */
  readonly markers: ReadonlyMap<string, number>;
}

/** How the margin is measured. */
interface MeasureOptions {
  /** The space between a page's end edge and its cards, in pixels. */
  readonly gap: number | undefined;
  /** Whether the margin shows markers, which are kept inside what the stage shows. */
  readonly markers: boolean;
}

const NOTHING_FOUND: LayerMeasurement = { rects: new Map(), offsets: new Map() };
const NOTHING_MEASURED: Measured = {
  annotations: new Map(),
  offsets: new Map(),
  markers: new Map(),
};

const isSameAnnotations = (
  a: ReadonlyMap<string, Annotation>,
  b: ReadonlyMap<string, Annotation>,
) => a.size === b.size && [...a].every(([key, annotation]) => b.get(key) === annotation);

// The measurement shown, keeping each of its parts that stayed the same, so what reads one part
// (the cards their offsets) draws again only when that part changed.
function kept(current: Measured, next: Measured): Measured {
  const annotations = isSameAnnotations(current.annotations, next.annotations)
    ? current.annotations
    : next.annotations;
  const offsets = isSameOffsets(current.offsets, next.offsets) ? current.offsets : next.offsets;
  const markers = isSameOffsets(current.markers, next.markers) ? current.markers : next.markers;
  const same =
    annotations === current.annotations &&
    offsets === current.offsets &&
    markers === current.markers;
  return same ? current : { annotations, offsets, markers };
}

// Each anchor's annotation, the one it had while its rectangles are the same.
function annotationsOf(
  rects: LayerMeasurement['rects'],
  had: ReadonlyMap<string, Annotation>,
): ReadonlyMap<string, Annotation> {
  const annotations = new Map<string, Annotation>();
  for (const [key, shown] of rects) {
    const was = had.get(key);
    const same = was?.rects && isSameRects(was.rects, shown);
    annotations.set(key, same ? was : { id: key, rects: shown });
  }
  return annotations;
}

// Calls back when a box holding the layer scrolls sideways, not when it scrolls up or down, since
// the margin scrolls with the pages; returns how to stop.
function watchSidewaysScroll(layer: HTMLElement, onScroll: () => void): () => void {
  const document = layer.ownerDocument;
  const scrolled = new WeakMap<Element, number>();
  const listener = (event: Event) => {
    const { target } = event;
    const box = isElement(target) ? target : document.scrollingElement;
    if (box?.contains(layer) && scrolledSideways(box, scrolled)) onScroll();
  };
  const options = { capture: true, passive: true } as const;
  document.addEventListener('scroll', listener, options);
  return () => document.removeEventListener('scroll', listener, options);
}

// What the pass waiting for the next frame measures: everything, the anchors a change of the
// content can have moved (and the selection), or only the markers' places.
type Due = { readonly kind: 'markers' } | { readonly kind: 'some'; readonly change: ContentChange };

const joinDue = (a: Due | null, b: Due): Due => {
  if (!a || a.kind === 'markers') return b;
  return b.kind === 'markers' ? a : { kind: 'some', change: joinChanges(a.change, b.change) };
};

const WHOLE: Due = { kind: 'some', change: 'whole' };
const SELECTION: Due = { kind: 'some', change: new Set() };

// Watches the layer: a resize measures everything, a change of width losing every place on the
// pages; a change of its content measures what it can have moved, its pages losing their places;
// a page the browser comes to draw calls `onPageDrawn`. Returns how to stop.
function observeLayer(
  layer: HTMLElement,
  view: Window & typeof globalThis,
  {
    places,
    schedule,
    onPageDrawn,
  }: { places: AnchorPlaces; schedule: (due: Due) => void; onPageDrawn: () => void },
): () => void {
  // Without resize observers, as in a test document, only changes of its content measure again.
  const resized = widthChanges(() => places.touch('all'));
  const observer = isFunction(view.ResizeObserver)
    ? new view.ResizeObserver((entries) => {
        resized(entries);
        schedule(WHOLE);
      })
    : null;
  observer?.observe(layer);
  if (layer.parentElement) observer?.observe(layer.parentElement);
  const content = new view.MutationObserver((records) => {
    places.touch(pagesTouched(records));
    // The margin's own cards changing places the markers again, and measures nothing else.
    const change = changedBlocks(records);
    schedule(change ? { kind: 'some', change } : { kind: 'markers' });
  });
  content.observe(layer, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeOldValue: true,
  });
  const undrawn = watchDrawnPages(layer, onPageDrawn);
  return () => {
    observer?.disconnect();
    content.disconnect();
    undrawn();
  };
}

/**
 * Measures the margin's anchors, cards and markers in a layer, one pass per frame at most: all of
 * them when `targets` change, and after each new `selection` (a new state) and each change of the
 * layer's content, only the anchors that change can have moved.
 */
function useAnchorRects(
  layer: HTMLElement | null,
  targets: ReadonlyMap<string, AnchorTarget>,
  { gap, markers: placesMarkers, selection }: MeasureOptions & { readonly selection: unknown },
): Measured {
  const [measured, setMeasured] = useState<Measured>(NOTHING_MEASURED);
  // What the last pass set, so a pass that measures the same sets nothing: a state update that
  // keeps the state still commits, empty, when React cannot drop it before rendering.
  const shown = useRef(measured);
  const latest = useRef(targets);
  // Asks for a pass at the next frame, once the observers are set up on the layer.
  const remeasure = useRef<((due: Due) => void) | null>(null);
  useLayoutEffect(() => {
    latest.current = targets;
    remeasure.current?.(WHOLE);
  }, [targets]);
  useLayoutEffect(() => {
    remeasure.current?.(SELECTION);
  }, [selection]);
  // The observers stay while the layer does, rather than being set up again for each state.
  useLayoutEffect(() => {
    const view = layer?.ownerDocument.defaultView;
    if (!layer || !view) return;
    let frame = 0;
    let due: Due | null = null;
    const heights = createBlockHeights();
    const places = createAnchorPlaces();
    // The anchors placed on skipped pages that may have moved there, measured when idle.
    const pending = new Set<string>();
    const passing = { heights, places, pending, gap };
    let found = NOTHING_FOUND;
    let annotations: ReadonlyMap<string, Annotation> = new Map();
    const publish = () => {
      const { offsets } = found;
      annotations = annotationsOf(found.rects, annotations);
      const markers = placesMarkers ? placeMarkers(layer, offsets) : offsets;
      const next = kept(shown.current, { annotations, offsets, markers });
      if (next === shown.current) return;
      shown.current = next;
      setMeasured(next);
    };
    const idle = createIdleQueue(view, (timeLeft) => {
      const targets = latest.current;
      found = measurePending(layer, { found, pending, timeLeft }, { targets, places, gap });
      publish();
      return pending.size > 0;
    });
    const pass = () => {
      frame = 0;
      if (due?.kind === 'some') {
        found = measureDue(layer, due.change, { ...passing, found, targets: latest.current });
        if (pending.size > 0) idle.request();
      }
      due = null;
      publish();
    };
    const schedule = (next: Due) => {
      due = joinDue(due, next);
      if (!frame) frame = view.requestAnimationFrame(pass);
    };
    remeasure.current = schedule;
    schedule(WHOLE);
    const unobserve = observeLayer(layer, view, {
      places,
      schedule,
      // A page coming into view while anchors on it wait to be measured measures them at once.
      onPageDrawn: () => {
        if (pending.size > 0) schedule(WHOLE);
      },
    });
    // A sideways scroll of the stage places the markers again, and measures nothing else.
    const unwatch = placesMarkers
      ? watchSidewaysScroll(layer, () => schedule({ kind: 'markers' }))
      : undefined;
    return () => {
      remeasure.current = null;
      view.cancelAnimationFrame(frame);
      idle.cancel();
      unobserve();
      unwatch?.();
    };
  }, [layer, gap, placesMarkers]);
  return measured;
}

// Each item's annotation, measured in the layer, with where its card and its marker sit.
export function useMarginGeometry(
  layer: HTMLElement | null,
  items: readonly CommentItem[],
  {
    open,
    ...options
  }: MeasureOptions & { readonly open: ReadonlySet<Key>; readonly selection: unknown },
) {
  const targets = useMemo(() => new Map(items.map((item) => [item.key, item.target])), [items]);
  const { annotations: measured, offsets, markers } = useAnchorRects(layer, targets, options);
  const annotations = useMemo(
    () => items.map((item) => measured.get(item.key) ?? { id: item.key, rects: [] }),
    [items, measured],
  );
  // With markers, each marker is set beside its page and its card opens beneath it unmoved; an
  // open card stays beside its page, where showing the card shows the page's edge too.
  const place = (key: string) => (open.has(key) ? offsets : markers).get(key);
  return {
    annotations,
    offsets: options.markers ? undefined : offsets,
    markerOffset: options.markers
      ? (annotation: Annotation) => place(String(annotation.id))
      : undefined,
  };
}
