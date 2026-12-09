// The margin's anchors that wait to be measured on pages the browser skips (DOCE-COMMENTS-3.11):
// measured a few at a time while the browser is idle, and at once when their page is drawn.

import { isFunction } from '../../utils/value-guards.js';
import { withMeasured } from './anchor-changes.js';
import type { AnchorPlaces } from './anchor-places.js';
import {
  type AnchorTarget,
  isSameRects,
  type LayerMeasurement,
  measureSome,
} from './anchor-rects.js';

// How many anchors an idle moment measures between looks at the time left.
const IDLE_BATCH = 8;
// The time an idle moment keeps for the browser, in milliseconds.
const IDLE_SPARE_MS = 4;
// How long a browser that cannot tell when it is idle waits, and the time it then takes.
const NO_IDLE_WAIT_MS = 50;
const NO_IDLE_BUDGET_MS = 10;

// Calls back when the browser is idle, with the time it has left; returns how to stop.
function whenIdle(
  view: Window & typeof globalThis,
  callback: (timeLeft: () => number) => void,
): () => void {
  if (isFunction(view.requestIdleCallback)) {
    const id = view.requestIdleCallback((deadline) => {
      callback(() => deadline.timeRemaining());
    });
    return () => view.cancelIdleCallback(id);
  }
  const id = view.setTimeout(() => {
    const end = view.performance.now() + NO_IDLE_BUDGET_MS;
    callback(() => end - view.performance.now());
  }, NO_IDLE_WAIT_MS);
  return () => view.clearTimeout(id);
}

/**
 * Runs `measure` while the browser is idle, again while it says more is left, once `request`
 * asks for it; one wait at a time.
 */
export function createIdleQueue(
  view: Window & typeof globalThis,
  measure: (timeLeft: () => number) => boolean,
) {
  let stop: (() => void) | null = null;
  const request = () => {
    stop ??= whenIdle(view, (timeLeft) => {
      stop = null;
      if (measure(timeLeft)) request();
    });
  };
  return {
    request,
    cancel() {
      stop?.();
      stop = null;
    },
  };
}

/**
 * Measures pending anchors, laying their pages out, a few at a time while the browser is idle;
 * returns them measured into `found`, leaving the others in `pending`.
 */
export function measurePending(
  layer: HTMLElement,
  {
    found,
    pending,
    timeLeft,
  }: { found: LayerMeasurement; pending: Set<string>; timeLeft: () => number },
  {
    targets,
    places,
    gap,
  }: { targets: ReadonlyMap<string, AnchorTarget>; places: AnchorPlaces; gap: number | undefined },
): LayerMeasurement {
  let measured = found;
  while (pending.size > 0 && timeLeft() > IDLE_SPARE_MS) {
    const batch = new Map<string, AnchorTarget>();
    for (const key of pending) {
      pending.delete(key);
      const target = targets.get(key);
      if (target) batch.set(key, target);
      if (batch.size === IDLE_BATCH) break;
    }
    const again = measureSome(layer, batch, { gap, places, skipped: () => false });
    measured = withMeasured(measured, again, isSameRects);
  }
  return measured;
}

/** Calls back when a page the browser skipped comes to be drawn; returns how to stop. */
export function watchDrawnPages(layer: HTMLElement, onDrawn: () => void): () => void {
  const listener = (event: Event) => {
    if ('skipped' in event && event.skipped === false) onDrawn();
  };
  // The event does not bubble: the layer hears it on its way down.
  layer.addEventListener('contentvisibilityautostatechange', listener, true);
  return () => layer.removeEventListener('contentvisibilityautostatechange', listener, true);
}

/** Calls back when an observed element changes width, which moves the lines inside every page. */
export function widthChanges(
  onChange: () => void,
): (entries: readonly ResizeObserverEntry[]) => void {
  const widths = new WeakMap<Element, number>();
  return (entries) => {
    let changed = false;
    for (const { target, contentRect } of entries) {
      if (widths.get(target) !== contentRect.width) changed = true;
      widths.set(target, contentRect.width);
    }
    if (changed) onChange();
  };
}
