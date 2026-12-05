// The editor context, and the pages' state, as stores a component reads a part of, so it draws
// again only when that part changes rather than on every state the editor shows (`useEditorPart`).
// No React context carries a value made per state: each store is one object for the editor's life.

import type { EditorState } from 'prosemirror-state';
import {
  createContext,
  createElement,
  type ReactNode,
  startTransition,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { EditorContext } from './editor-context.js';

/** A value the editor shows last, such as its context, with a way to hear when it changes. */
export interface ShownStore<T> {
  /** The value of the editor's last commit. */
  get: () => T;
  /** The value of the editor's latest render, for the parts that follow it at once. */
  drawn(): T;
  subscribe: (listener: () => void) => () => void;
}

type EditorStore = ShownStore<EditorContext>;

interface OwnedShownStore<T> extends ShownStore<T> {
  draw(value: T): void;
  set(value: T): void;
}

function createShownStore<T>(first: T): OwnedShownStore<T> {
  let current = first;
  let drawing = first;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    drawn: () => drawing,
    draw(value) {
      drawing = value;
    },
    set(value) {
      drawing = value;
      if (value === current) return;
      current = value;
      for (const listener of Array.from(listeners)) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const DocumentEditorStoreContext = createContext<EditorStore | null>(null);

/** The pages' state while they are a projection of the editor's, as the editor shows it last. */
export const EditorPagesStoreContext = createContext<ShownStore<EditorState | null> | null>(null);

/**
 * A store the editor keeps at a value it shows, such as its context, for the components inside it.
 * It holds the first value from the first render, so the parts draw in the editor's first commit,
 * and takes each later one in the layout effect of the commit that shows it, so a render React
 * drops never runs its listeners ahead of the document. The parts that follow at once and draw in
 * the editor's own render read the value that render draws (`drawn`), as a React context would
 * give it, so they draw once.
 */
export function useShownStore<T>(value: T): ShownStore<T> {
  const [store] = useState(() => createShownStore(value));
  store.draw(value);
  useLayoutEffect(() => store.set(value), [store, value]);
  return store;
}

/**
 * The parts inside it read `context` as a store, as they would inside the editor that has it: for
 * a part a host places outside the editor and hands its context.
 */
export function EditorContextScope({
  context,
  children,
}: {
  readonly context: EditorContext;
  readonly children: ReactNode;
}): ReactNode {
  const store = useShownStore(context);
  return createElement(DocumentEditorStoreContext, { value: store }, children);
}

/** How a part follows the editor. */
interface EditorPartOptions {
  /**
   * Draws a changed part in the commit that follows the document's, in the key's own task, for
   * what must follow at once (overlays on the page); otherwise in a later render React may
   * interrupt (`startTransition`).
   */
  readonly urgent?: boolean | undefined;
}

/** How a part follows the editor, and when it changed. */
interface ShownPartOptions<T> extends EditorPartOptions {
  /** Whether two parts are the same; `Object.is` by default. */
  readonly isEqual?: ((a: T, b: T) => boolean) | undefined;
}

// The part a hook shows, with the value and the selector it was read from.
interface Held<S extends object, T> {
  readonly source: S | null;
  readonly selector: (source: S) => T;
  readonly value: T | null;
}

const read = <S extends object, T>(source: S | null, selector: (source: S) => T): Held<S, T> => ({
  source,
  selector,
  value: source === null ? null : selector(source),
});

/**
 * A part of a value the editor shows, as `selector` reads it from the store's value. The selector
 * runs when the store takes a value; the component draws again only when the part changed by
 * `isEqual`, in a later render React may interrupt unless `urgent`. When
 * nothing changed there is no render and no commit. A changed selector is read at once. Null
 * without a store, or while the store holds null.
 */
function useShownPart<S extends object, T>(
  store: ShownStore<S | null> | null,
  selector: (source: S) => T,
  { isEqual = Object.is, urgent = false }: ShownPartOptions<T> = {},
): T | null {
  const [held, setHeld] = useState<Held<S, T>>(() => read(store?.get() ?? null, selector));
  // An urgent part drawn in the editor's own render reads the value that render draws; a selector
  // other than the one the held part was read with reads the value shown last, and so does a return
  // to the held selector after the store moved on while another one was read, as no part was then
  // held for it.
  const drawn = urgent ? (store?.drawn() ?? null) : held.source;
  const value = useMemo(() => {
    const current = urgent ? drawn : (store?.get() ?? null);
    if (held.selector === selector && held.source === current) return held.value;
    const next = read(current, selector).value;
    return held.value !== null && next !== null && isEqual(held.value, next) ? held.value : next;
  }, [held, selector, isEqual, store, drawn, urgent]);
  const latest = useRef({ selector, isEqual, value });
  useLayoutEffect(() => {
    latest.current = { selector, isEqual, value };
  });
  useLayoutEffect(() => {
    if (!store) return undefined;
    const follow = () => {
      const shown = latest.current;
      const next = read(store.get(), shown.selector);
      const same =
        shown.value === null || next.value === null
          ? shown.value === next.value
          : shown.isEqual(shown.value, next.value);
      if (same) return;
      latest.current = { ...shown, value: next.value };
      if (urgent) setHeld(next);
      else startTransition(() => setHeld(next));
    };
    // A value the store took between this part's first render and now.
    follow();
    return store.subscribe(follow);
  }, [store, urgent]);
  return value;
}

/**
 * A part of the editor holding the calling component, as `selector` reads it from the editor
 * context (`useShownPart`). Null outside an editor.
 */
export function useEditorPart<T>(
  selector: (editor: EditorContext) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
  options: EditorPartOptions = {},
): T | null {
  return useShownPart(useContext(DocumentEditorStoreContext), selector, { ...options, isEqual });
}

const pagesState = (pages: EditorState) => pages;

/**
 * The pages' state while they are a projection of the editor's, in a later render React may
 * interrupt, as the chrome follows the editor; null in the web layout.
 */
export function useEditorPages(): EditorState | null {
  return useShownPart(useContext(EditorPagesStoreContext), pagesState);
}

const wholeContext = (editor: EditorContext) => editor;

/**
 * A part of the editor's state for a host's component inside the editor: `useEditorPart`, drawn
 * when the part changes in a render after the one that draws the document (DOCE-EDITOR-4.20).
 */
export function useDocumentEditorState<T>(
  selector: (editor: EditorContext) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T | null {
  return useEditorPart(selector, isEqual);
}

/**
 * The editor holding the calling component, for a host's controls rendered inside it, such as its
 * `children` or a toolbar item; null outside an editor. It draws its caller for every state the
 * editor shows, in a render after the one that draws the document.
 */
export function useDocumentEditor(): EditorContext | null {
  return useDocumentEditorState(wholeContext);
}

/**
 * A value as the chrome follows the editor with it: the one it had through the render that draws
 * the document, then the new one in a later render React may interrupt. It is taken in the same
 * transition as the parts that read the store (`useEditorPart`), so the chrome draws each state in
 * one render (DOCE-EDITOR-1.7).
 */
export function useFollowingValue<T>(value: T): T {
  const [shown, show] = useState(value);
  useLayoutEffect(() => {
    startTransition(() => show(value));
  }, [value]);
  return shown;
}

/**
 * The host's content inside the editor, such as its side panels, as it follows the editor: the
 * elements it had through the render that draws the document, so React leaves them as they were
 * there, then the new ones in the later render in which the parts reading the store follow.
 */
export function Following({ children }: { readonly children: ReactNode }): ReactNode {
  return useFollowingValue(children);
}

const NO_EDITOR = () => null;

/**
 * Reads the context the editor shows last, for an action to run on when it runs (a press, a
 * choice, a menu opening) rather than on one captured as its caller drew; null outside an editor.
 * It never draws its caller.
 */
export function useEditorReader(): () => EditorContext | null {
  const store = useContext(DocumentEditorStoreContext);
  return store ? store.get : NO_EDITOR;
}

/**
 * The editor holding the calling component as the store it shows its contexts through, for work
 * that follows each state without drawing its caller, such as a timer restarted on every change;
 * null outside an editor.
 */
export function useEditorStore(): ShownStore<EditorContext> | null {
  return useContext(DocumentEditorStoreContext);
}
