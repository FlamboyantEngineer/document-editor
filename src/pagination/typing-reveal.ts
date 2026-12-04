// Typed text keeps the caret in view (DOCE-EDITING-2.12) without a layout read on the typed key:
// the key's mirror onto the pages carries no scroll, as reading the caret's place there would lay
// the pages out on every key. The caret is brought into view on the frame after the key instead,
// once a frame at most, and only when it may have left the view: the writer scrolled since it was
// last shown, or the pages were laid out again, as they are when a typed block gains or loses a
// line, which may move the caret to another line or page.

import type { EditorView } from 'prosemirror-view';
import { revealCaret } from '../engine/selection-reveal.js';
import { scrollerOf } from '../utils/scroll-frame.js';

/** What a typing reveal reads. */
interface TypingRevealOptions {
  /** The view that shows the caret. */
  readonly view: EditorView;
  /** Runs a callback on the next animation frame and returns how to cancel it. */
  readonly schedule: (run: () => void) => () => void;
  /** Brings the caret into view, saying whether it found the caret; by default `revealCaret`. */
  readonly revealCaret?: ((view: EditorView) => boolean) | undefined;
}

/** Brings the caret into view after typed keys, once a frame at most. */
export interface TypingReveal {
  /** A key typed text into the pages without asking to scroll to it. */
  typed(): void;
  /** The pages were laid out again, which may have moved the caret. */
  laidOut(): void;
  stop(): void;
}

/** Brings the caret into view after the keys that type text, on the frame after them. */
export function createTypingReveal({
  view,
  schedule,
  revealCaret: reveal = revealCaret,
}: TypingRevealOptions): TypingReveal {
  // Whether the caret was in view when last shown, and nothing has moved the view or the pages since.
  let inView = false;
  // Whether text was typed since the pages were last laid out.
  let typing = false;
  let cancel: (() => void) | null = null;
  const watched = { scroller: null as Element | null, top: 0 };
  // A scroll the reveal did not make leaves the caret wherever it is, and the writer reading there
  // until the next key: a layout of what was typed before it brings nothing back.
  const onScroll = () => {
    if (watched.scroller?.scrollTop === watched.top) return;
    inView = false;
    typing = false;
  };
  const watch = (scroller: Element | null) => {
    if (scroller === watched.scroller) return;
    watched.scroller?.removeEventListener('scroll', onScroll);
    scroller?.addEventListener('scroll', onScroll, { passive: true });
    watched.scroller = scroller;
  };
  // On the frame after the key the pages are laid out for drawing anyway, so the caret's box costs
  // no layout of its own.
  const show = () => {
    cancel = null;
    if (view.isDestroyed) return;
    inView = reveal(view);
    const scroller = scrollerOf(view.dom);
    watch(scroller);
    watched.top = scroller?.scrollTop ?? 0;
  };
  const request = () => {
    cancel ??= schedule(show);
  };
  return {
    typed() {
      typing = true;
      if (!inView) request();
    },
    laidOut() {
      inView = false;
      if (!typing) return;
      typing = false;
      request();
    },
    stop() {
      cancel?.();
      cancel = null;
      watch(null);
    },
  };
}
