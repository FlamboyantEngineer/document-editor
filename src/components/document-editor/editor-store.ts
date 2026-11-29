// The editor context as a store a component reads a part of, so it draws again only when that part
// changes rather than on every state the editor shows (`useEditorPart`). No React context carries
// a value made per state: the store is one object for the editor's life.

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

/** The editor context the editor shows last, with a way to hear when it changes. */
interface EditorStore {
  /** The context of the editor's last commit. */
  get(): EditorContext | null;
  /** The context of the editor's latest render, for the parts that follow it at once. */
  drawn(): EditorContext | null;
  subscribe(listener: () => void): () => void;
}

interface OwnedEditorStore extends EditorStore {
  draw(context: EditorContext): void;
  set(context: EditorContext): void;
}

function createEditorStore(first: EditorContext): OwnedEditorStore {
  let current = first;
  let drawing = first;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    drawn: () => drawing,
    draw(context) {
      drawing = context;
    },
    set(context) {
      drawing = context;
      if (context === current) return;
      current = context;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const DocumentEditorStoreContext = createContext<EditorStore | null>(null);

/**
 * A store the editor keeps at the context it shows, for the components inside it. It holds the
 * first context from the first render, so the parts draw in the editor's first commit, and takes
 * each later one in the layout effect of the commit that shows it, so a render React drops never
 * runs its listeners ahead of the document. The parts that follow at once and draw in the
 * editor's own render read the context that render draws (`drawn`), as a React context would
 * give it, so they draw once.
 */
export function useEditorStore(context: EditorContext): EditorStore {
  const [store] = useState(() => createEditorStore(context));
  store.draw(context);
  useLayoutEffect(() => store.set(context), [store, context]);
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
  const store = useEditorStore(context);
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

// The part a hook shows, with the context and the selector it was read from.
interface Held<T> {
  readonly context: EditorContext | null;
  readonly selector: (editor: EditorContext) => T;
  readonly value: T | null;
}

const read = <T>(
  context: EditorContext | null,
  selector: (editor: EditorContext) => T,
): Held<T> => ({
  context,
  selector,
  value: context ? selector(context) : null,
});

/**
 * A part of the editor holding the calling component, as `selector` reads it from the editor
 * context. The selector runs when the editor takes a state; the component draws again only when
 * the part changed by `isEqual` (by default `Object.is`), in a later render React may interrupt
 * unless `urgent`. When nothing changed there is no render and no commit. A changed selector is
 * read at once. Null outside an editor.
 */
export function useEditorPart<T>(
  selector: (editor: EditorContext) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
  { urgent = false }: EditorPartOptions = {},
): T | null {
  const store = useContext(DocumentEditorStoreContext);
  const [held, setHeld] = useState(() => read(store?.get() ?? null, selector));
  // An urgent part drawn in the editor's own render reads the context that render draws; a
  // selector other than the one the held part was read with reads the context shown last.
  const drawn = urgent ? (store?.drawn() ?? null) : held.context;
  const value = useMemo(() => {
    if (held.selector === selector && held.context === drawn) return held.value;
    const next = read(urgent ? drawn : (store?.get() ?? null), selector).value;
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
    // A state the editor took between this part's first render and now.
    follow();
    return store.subscribe(follow);
  }, [store, urgent]);
  return value;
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
