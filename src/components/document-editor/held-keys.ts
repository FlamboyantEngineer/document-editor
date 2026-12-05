// Held keys on a slow machine (DOCE-EDITOR-1.11): when a key's handling takes longer than the
// keys come, the browser hands the page the keys that waited one after another, and paints once
// after them. Drawing each of them on the pages is work the reader never sees. While more input
// waits, the view takes a typed key's state without drawing it, so the next key acts on it, and
// draws the latest state once: when no input waits, when anything but a typed character comes, or
// once the waiting keys are done.

import type { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isFields, isFunction } from '../../utils/value-guards.js';

// The browser's report of input waiting for the page, where it has one.
interface Scheduling {
  isInputPending?: () => boolean;
}

/** Whether the browser holds input for the page a view is in that the page has not taken yet. */
export function inputWaits(view: EditorView): boolean {
  // A view stands in without an element, as a test's may.
  const { dom } = view as { dom?: Element };
  const navigator = dom?.ownerDocument.defaultView?.navigator;
  const scheduling = navigator && 'scheduling' in navigator ? navigator.scheduling : undefined;
  return isScheduling(scheduling) && scheduling.isInputPending?.() === true;
}

// Whether a navigator's scheduling is one this reads: an object, with `isInputPending` callable.
const isScheduling = (value: unknown): value is Scheduling =>
  isFields(value) && (value['isInputPending'] === undefined || isFunction(value['isInputPending']));

// The events after which the view's drawing must be its state's: all but a typed character.
const DRAWING_EVENTS = [
  'mousedown',
  'keydown',
  'compositionstart',
  'copy',
  'cut',
  'paste',
  'drop',
  'dragstart',
  'focusout',
] as const;

// A key that types a character, which the view takes as typed text.
const typesCharacter = (event: Event) =>
  event instanceof KeyboardEvent &&
  event.key.length === 1 &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.altKey;

/** The states a view took without drawing them. */
export interface HeldKeys {
  /** Takes a state as the view's without drawing it. */
  hold(view: EditorView, state: EditorState): void;
  /**
   * The state the view last drew, while it holds a later one, put back as the view's so the next
   * drawing starts from it; null while it holds none.
   */
  release(view: EditorView): EditorState | null;
  /** Draws the latest state before any event but a typed character; returns how to stop. */
  watch(view: EditorView): () => void;
}

/** A view's held keys, which `drawLatest` draws once nothing more waits. */
export function createHeldKeys(drawLatest: (view: EditorView) => void): HeldKeys {
  let drawn: EditorState | null = null;
  let timer = 0;
  const draw = (view: EditorView) => {
    if (drawn && !view.isDestroyed) drawLatest(view);
  };
  return {
    hold(view, state) {
      drawn ??= view.state;
      view.state = state;
      const owner = view.dom.ownerDocument.defaultView;
      if (timer || !owner) return;
      timer = owner.setTimeout(() => {
        timer = 0;
        draw(view);
      }, 0);
    },
    release(view) {
      const was = drawn;
      drawn = null;
      if (was) view.state = was;
      return was;
    },
    watch(view) {
      const before = (event: Event) => {
        if (!typesCharacter(event)) draw(view);
      };
      for (const type of DRAWING_EVENTS) view.dom.addEventListener(type, before, true);
      return () => {
        for (const type of DRAWING_EVENTS) view.dom.removeEventListener(type, before, true);
        view.dom.ownerDocument.defaultView?.clearTimeout(timer);
        timer = 0;
      };
    },
  };
}

/**
 * Sends a host's state updates (`onStateChange`) in their order, holding those that come while
 * more input waits for the page a view is in and sending them together once none does, or once the
 * waiting input is done, so the host draws the keys that waited in one render (DOCE-EDITOR-1.11).
 */
export function holdUpdates<U>(): (update: U, send: (update: U) => void, view: EditorView) => void {
  const queue: { update: U; send: (update: U) => void }[] = [];
  let timer = 0;
  let owner: Window | null = null;
  const flush = () => {
    if (timer) owner?.clearTimeout(timer);
    timer = 0;
    for (const { update, send } of queue.splice(0)) send(update);
  };
  return (update, send, view) => {
    if (inputWaits(view)) {
      queue.push({ update, send });
      owner = view.dom.ownerDocument.defaultView;
      if (!timer && owner) timer = owner.setTimeout(flush, 0);
      return;
    }
    flush();
    send(update);
  };
}
