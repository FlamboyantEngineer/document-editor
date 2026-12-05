// The area that scrolls an element vertically, and the part of the window it shows, so the editor
// scrolls its own frame and not every scrolling ancestor, as `Element.scrollIntoView` does. A box
// brought into that frame (`revealBox`) rests clear of what floats over its edges, which the
// frame's CSS scroll padding states, as the editor's banners do through `--de-banners-height`.

/** A box in the window, as `getBoundingClientRect` gives it. */
export interface WindowBox {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/**
 * Where a box comes to rest when it is not in view: as little scrolling as shows it (`nearest`), its
 * middle at the frame's middle (`center`), its top a third of the way down (`third`), its top at
 * the frame's top (`start`) or its bottom at the frame's bottom (`end`).
 */
export type RevealAlign = 'nearest' | 'center' | 'third' | 'start' | 'end';

/** How `revealBox` brings a box into view. */
export interface RevealBoxOptions {
  /** Defaults to `nearest`. */
  readonly align?: RevealAlign | undefined;
  /** Defaults to `instant`. */
  readonly behavior?: ScrollBehavior | undefined;
  /** Scrolls a box already in view too, as `start` asks. Defaults to false. */
  readonly always?: boolean | undefined;
}

// How far a revealed box keeps from the frame's edges, as ProseMirror's own scroll margin.
const margin = 5;

/** The nearest ancestor that scrolls an element vertically, else the window's scrolling element. */
export function scrollerOf(element: Element): Element | null {
  const { ownerDocument } = element;
  const owner = ownerDocument.defaultView;
  for (let at = element.parentElement; at && owner; at = at.parentElement) {
    if (/auto|scroll/.test(owner.getComputedStyle(at).overflowY)) return at;
  }
  return ownerDocument.scrollingElement;
}

// A span of the window, top to bottom, in pixels from its top.
interface WindowSpan {
  readonly top: number;
  readonly bottom: number;
}

/** The part of the window, top to bottom, that a scroller shows. */
export function frameOf(scroller: Element): WindowSpan {
  const owner = scroller.ownerDocument;
  if (scroller === owner.scrollingElement) {
    return { top: 0, bottom: owner.defaultView?.innerHeight ?? scroller.clientHeight };
  }
  const { top } = scroller.getBoundingClientRect();
  return { top, bottom: top + scroller.clientHeight };
}

// A length of the scroller's computed style in pixels; `auto` and anything else unread is 0.
const pixels = (value: string | undefined) => Number.parseFloat(value ?? '') || 0;

// The part of the window a scroller shows, on every side.
function outerFrameOf(scroller: Element): WindowBox {
  const owner = scroller.ownerDocument;
  if (scroller === owner.scrollingElement) {
    const window = owner.defaultView;
    const bottom = window?.innerHeight ?? scroller.clientHeight;
    return { top: 0, left: 0, bottom, right: window?.innerWidth ?? scroller.clientWidth };
  }
  const { top, left } = scroller.getBoundingClientRect();
  return { top, left, bottom: top + scroller.clientHeight, right: left + scroller.clientWidth };
}

/**
 * The part of the window a scroller shows on every side, less its scroll padding: where content
 * brought into view may rest, clear of what floats over the scroller's edges.
 */
export function viewingFrameOf(scroller: Element): WindowBox {
  const outer = outerFrameOf(scroller);
  const style = scroller.ownerDocument.defaultView?.getComputedStyle(scroller);
  return {
    top: outer.top + pixels(style?.scrollPaddingTop),
    bottom: outer.bottom - pixels(style?.scrollPaddingBottom),
    left: outer.left + pixels(style?.scrollPaddingLeft),
    right: outer.right - pixels(style?.scrollPaddingRight),
  };
}

// How far to scroll along one axis to bring a span (`from` to `to`) between `start` and `end`.
function offsetAlong(
  span: { from: number; to: number },
  frame: { start: number; end: number },
  { align, always }: { align: RevealAlign; always: boolean },
): number {
  const start = frame.start + margin;
  const end = frame.end - margin;
  const shown = span.from >= start && span.to <= end;
  if (shown && !always) return 0;
  // A span taller than the frame shows its start.
  if (align === 'start' || span.to - span.from > end - start) return span.from - start;
  if (align === 'center') return (span.from + span.to) / 2 - (frame.start + frame.end) / 2;
  if (align === 'third') return span.from - (frame.start + (frame.end - frame.start) / 3);
  if (align === 'end') return span.to - end;
  return span.from < start ? span.from - start : span.to - end;
}

/**
 * Scrolls a scroller, and nothing around it, to bring a box of the window into view: vertically
 * as `align` asks, and sideways only as far as shows the box's start when it is outside the width
 * shown. False when it did not need to scroll.
 */
export function revealBox(scroller: Element, box: WindowBox, options: RevealBoxOptions = {}) {
  const { align = 'nearest', behavior = 'instant', always = false } = options;
  const frame = viewingFrameOf(scroller);
  const down = offsetAlong(
    { from: box.top, to: box.bottom },
    { start: frame.top, end: frame.bottom },
    { align, always },
  );
  const across =
    scroller.scrollWidth > scroller.clientWidth
      ? offsetAlong(
          { from: box.left, to: box.left },
          { start: frame.left, end: frame.right },
          { align: 'nearest', always: false },
        )
      : 0;
  if (Math.abs(down) < 1 && Math.abs(across) < 1) return false;
  const top = scroller.scrollTop + Math.round(down);
  const left = scroller.scrollLeft + Math.round(across);
  if (behavior === 'smooth') scroller.scrollTo({ top, left, behavior });
  else {
    scroller.scrollTop = top;
    scroller.scrollLeft = left;
  }
  return true;
}
