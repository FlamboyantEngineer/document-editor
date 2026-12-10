// DocumentEditor on a paged projection (PG-40). The host's state is the canonical state: the whole
// document, each section on one page with whole blocks, which takes every edit and the undo
// history. The engine renders a projection of it on pages (`createPagedProjection`), and the
// toolbar, menus and dialogs act on the engine's view as a view of the canonical state
// (`createCanonicalView`). Input on the pages becomes canonical transactions, which pass through the
// editor's dispatch body (suggestions, proofing) to the host; each state the host commits is shown
// on the pages again.

import type {
  RichTextEngineCommit,
  RichTextEngineEvents,
} from '@flamboyantengineer/ui-components/rich-text-editor';
import { type EditorState, Selection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { CanonicalChange, CanonicalTaken, PagedProjection } from '../../pagination/index.js';
import type { ShownStore } from './editor-store.js';
import { holdUpdates } from './held-keys.js';
import type { EngineViewEvents } from './use-editor-engine.js';

/**
 * A projection the editor renders. Its states reach the pages and the chrome outside React: the
 * latest is the projection's own (`projection.projection`), and each is told as the pages take it,
 * so a layout or a projection state draws nothing in React that shows nothing new (DOCE-EDITOR-1.7).
 */
/**
 * What the editor's side of the pages reads and drives (`usePagedEditor`, `usePagedView`): the
 * projection's state and canonical view, and the host states it is handed.
 */
export interface PagedPages {
  readonly projection: Pick<PagedProjection, 'state' | 'canonicalView'>;
  /** Hands the projection a host state (`PagedEditor.update`). */
  readonly update: (state: EditorState) => void;
}

export interface PagedEditor extends PagedPages {
  readonly projection: PagedProjection;
  /** Hears each projection state as the pages take it; returns how to stop. */
  readonly onState: (listener: (state: EditorState) => void) => () => void;
  /**
   * Hands the projection a host state (`PagedProjection.update`). The pages are told once, of the
   * state that shows it, not of the states the projection passes through on the way, as one with
   * the new plugins alone over the pages of the document before.
   */
  readonly update: (state: EditorState) => void;
}

type DispatchBody = NonNullable<RichTextEngineEvents['dispatchTransaction']>;
type EngineEvents = Omit<RichTextEngineEvents, 'props'>;

/** The engine's dispatch body for the projection: every transaction goes to the projection. */
export function projectionDispatch(projection: PagedProjection): DispatchBody {
  return (tr, _view, commit) => {
    projection.receive(tr);
    commit.applyState(projection.projection);
  };
}

/** What a canonical transaction from the pages passes through before the host commits it. */
interface CanonicalCommit {
  /** The editor's dispatch body (suggestions, proofing), as the engine would run it. */
  readonly body: DispatchBody;
  readonly onStateChange: (update: (state: EditorState) => EditorState) => void;
  /** The engine's events, told of each canonical transaction as the engine tells of its own. */
  readonly events: EngineEvents;
}

/**
 * The host states the pages' own commits made, each with its place in the order the pages sent
 * them; how many they have sent, and the last one the host has taken. React may commit a render
 * of an older host state after the pages sent a newer selection, as a key's caret after a click's:
 * showing it as it is would put the older caret back (DOCE-PAGINATION-7.25).
 */
interface OwnHostStates {
  readonly order: WeakMap<EditorState, number>;
  sent: number;
  taken: number;
}

// Sends the host an update of the pages' own, noting the state it makes as theirs.
function commitOwn(
  own: OwnHostStates,
  onStateChange: CanonicalCommit['onStateChange'],
  update: (state: EditorState) => EditorState,
): void {
  own.sent += 1;
  const place = own.sent;
  onStateChange((state) => {
    own.taken = Math.max(own.taken, place);
    const next = update(state);
    if (next !== state) own.order.set(next, place);
    return next;
  });
}

/**
 * The host state to show on the pages: none for one the pages made and have since sent a later
 * one after; while the host has not taken all the pages sent, its state with the pages' selection
 * when it holds the same document, so a caret on its way to the host is not drawn back.
 */
function hostStateToShow(
  own: OwnHostStates,
  state: EditorState,
  shown: EditorState,
): EditorState | null {
  const place = own.order.get(state);
  if (place !== undefined && place < own.sent) return null;
  if (own.taken >= own.sent || state.selection.eq(shown.selection)) return state;
  if (state.doc !== shown.doc && !state.doc.eq(shown.doc)) return state;
  const selection = Selection.fromJSON(state.doc, shown.selection.toJSON());
  return state.apply(state.tr.setSelection(selection).setMeta('addToHistory', false));
}

// A commit that applies to the host's latest state; a transaction made on a state the host no
// longer holds, as after a suggestion rewrote one before it, is dropped and the pages drawn again.
// Taken as the projection applied it to the state the host still holds, it is that state the
// projection made, so what the plugins appended, such as new element ids, is the same on both
// (DOCE-PAGINATION-7.19). Another transaction in its place on the same state, as the suggestion
// it was rewritten as, is applied there at once, and the pages hold what it made
// (`taken`, DOCE-PAGINATION-7.26).
function hostCommit(
  tr: Transaction,
  {
    onStateChange,
    resync,
    made,
    own,
  }: {
    onStateChange: CanonicalCommit['onStateChange'];
    resync: (made?: CanonicalChange | null) => void;
    made: CanonicalChange | null;
    own: OwnHostStates;
  },
): RichTextEngineCommit & {
  readonly committed: () => boolean;
  readonly taken: () => CanonicalTaken | undefined;
} {
  let committed = false;
  let taken: CanonicalTaken | undefined;
  const apply = (next: Transaction) => {
    if (made && next !== tr && next.before === made.from.doc)
      taken = made.from.applyTransaction(next);
    const to = next === tr ? made?.to : taken?.state;
    commitOwn(own, onStateChange, (state) => {
      if (made && to && state === made.from) return to;
      if (next.before.eq(state.doc)) return state.apply(next);
      queueMicrotask(() => resync());
      return state;
    });
  };
  return {
    applyDefault(override) {
      committed = true;
      apply(override ?? tr);
    },
    applyState(next) {
      committed = true;
      commitOwn(own, onStateChange, () => next);
    },
    committed: () => committed,
    taken: () => taken,
  };
}

// The canonical view as a transaction's body sees it: on the state the transaction was made on, as
// the engine's view holds the state before its own transactions.
function onHostState(view: EditorView, host: EditorState): EditorView {
  return new Proxy(view, {
    get: (target, key) => {
      if (key === 'state') return host;
      return isViewKey(target, key) ? target[key] : undefined;
    },
  });
}

// Whether a property name is one a view has, its own or its class's.
const isViewKey = (view: EditorView, key: string | symbol): key is keyof EditorView => key in view;

// Where canonical transactions go and what they are shown with: the projection, the host's
// latest state, and the engine's view as a view of the canonical state.
interface PagedTarget {
  readonly paged: PagedPages | null;
  readonly host: EditorState;
  readonly view: EditorView | null;
}

/**
 * The engine's events for the projection, from the editor's stable ones (`useEngineView`): the
 * view the engine mounts is attached to the
 * projection, and the host's events see the canonical view and state. Transactions are told of as
 * the canonical state takes them (`usePagedEditor`), not as the projection does.
 */
export function useProjectionEvents(
  projection: PagedProjection | null,
  events: EngineViewEvents,
): EngineEvents {
  const wrapped = useMemo<EngineEvents | null>(() => {
    if (!projection) return null;
    let detach: (() => void) | null = null;
    let previous = projection.state;
    const canonical = (view: EditorView) => projection.canonicalView(view);
    return {
      onMounted(view) {
        detach = projection.attach(view);
        events.onMounted(view, canonical(view));
      },
      onUnmounted() {
        detach?.();
        detach = null;
        events.onUnmounted?.();
      },
      onSelectionChange: (_selection, view) =>
        events.onSelectionChange?.(projection.state.selection, canonical(view)),
      onUpdated(view) {
        const before = previous;
        previous = projection.state;
        if (before !== previous) events.onUpdated?.(canonical(view), before);
      },
      afterCommit: (view) => events.afterCommit?.(canonical(view)),
    };
  }, [projection, events]);
  return wrapped ?? events;
}

/** What DocumentEditor gives its projection. */
interface PagedEditorOptions extends CanonicalCommit {
  readonly state: EditorState;
  /** Associates the accepted transaction with the update before held keys can defer it. */
  readonly trackCommit?:
    | ((update: (state: EditorState) => EditorState) => (state: EditorState) => EditorState)
    | undefined;
}

/**
 * DocumentEditor's side of the projection: where the canonical transactions input on the pages
 * makes go (`onCanonical`), through the editor's dispatch body to the host, a transaction the body
 * drops taken back off the pages; and where the projection's layouts are told (`onLayout`).
 * `usePagedView` connects it to the projection and the engine's view.
 */
export function usePagedEditor(options: PagedEditorOptions) {
  const latestRef = useRef(options);
  const targetRef = useRef<PagedTarget>({ paged: null, host: options.state, view: null });
  useEffect(() => {
    latestRef.current = options;
  }, [options]);
  return useMemo(() => {
    const own: OwnHostStates = { order: new WeakMap(), sent: 0, taken: 0 };
    // The host draws the keys that waited for the page in one render (DOCE-EDITOR-1.11).
    const holdUpdate = holdUpdates<Parameters<CanonicalCommit['onStateChange']>[0]>();
    // Shows the host's state again on the pages. After a transaction the host did not commit, as
    // proofing results it takes as an update of its own, that is the state before the transaction,
    // not the state React last drew, which may predate a selection the pages have since sent, as
    // a key extending it, and would draw it back over the browser's (DOCE-PAGINATION-7.12).
    const resync = (made: CanonicalChange | null = null) => {
      const { paged, host } = targetRef.current;
      paged?.update(made && paged.projection.state === made.to ? made.from : host);
    };
    return {
      targetRef,
      own,
      onCanonical: (
        tr: Transaction,
        made: CanonicalChange | null = null,
      ): CanonicalTaken | undefined => {
        const { view, host: held } = targetRef.current;
        if (!view) return undefined;
        const { body, events, onStateChange: send, trackCommit } = latestRef.current;
        events.onTransaction?.(tr, view);
        const onStateChange: CanonicalCommit['onStateChange'] = (update) =>
          holdUpdate(trackCommit?.(update) ?? update, send, view);
        const host = hostCommit(tr, { onStateChange, resync, made, own });
        // The body sees the state the transaction was made on: the host's, or, while the host has
        // not yet drawn the one the pages made it on, that one (DOCE-PAGINATION-7.26).
        const before =
          held.doc === tr.before ? held : made?.from.doc === tr.before ? made.from : null;
        body(tr, before ? onHostState(view, before) : view, host);
        if (!host.committed()) resync(made);
        return host.taken();
      },
      onLayout: (tr: Transaction) => {
        const { view } = targetRef.current;
        if (view) latestRef.current.events.onTransaction?.(tr, view);
      },
    };
  }, []);
}

/**
 * The engine's view as the editor's chrome sees it: the canonical view while the pages are a
 * projection, which then shows each state the host commits, by the difference from the one it
 * shows (DOCE-PAGINATION-7.12).
 */
export function usePagedView(
  paged: PagedPages | null,
  view: EditorView | null,
  {
    state,
    targetRef,
    own,
  }: { state: EditorState; targetRef: RefObject<PagedTarget>; own: OwnHostStates },
): EditorView | null {
  const projection = paged?.projection ?? null;
  const chrome = useMemo(
    () => (projection && view ? projection.canonicalView(view) : view),
    [projection, view],
  );
  // Opening effects in the editor body can send canonical edits on this same commit.
  useLayoutEffect(() => {
    targetRef.current = { paged, host: state, view: projection ? chrome : null };
  });
  useEffect(() => {
    if (!paged) return;
    const shown = hostStateToShow(own, state, paged.projection.state);
    if (shown) paged.update(shown);
  }, [paged, state, own]);
  return chrome;
}

type ViewProps = NonNullable<RichTextEngineEvents['props']>;
type DomEventHandlers = NonNullable<ViewProps['handleDOMEvents']>;

// The DOM event handlers, each seeing the canonical view.
function canonicalEvents(
  handlers: DomEventHandlers,
  canonical: (view: EditorView) => EditorView,
): DomEventHandlers {
  const events: DomEventHandlers = {};
  for (const name of Object.keys(handlers)) {
    const handler = handlers[name];
    if (handler) events[name] = (view: EditorView, event: Event) => handler(canonical(view), event);
  }
  return events;
}

/**
 * The editor's own view props over a projection: their handlers see the canonical view, so the
 * host's keys, pasted figures and focus act on the canonical state.
 */
export function canonicalViewProps(
  props: ViewProps,
  projection: PagedProjection | null,
): ViewProps {
  if (!projection) return props;
  const canonical = (view: EditorView) => projection.canonicalView(view);
  const { handleKeyDown, handlePaste, handleDrop, handleDOMEvents } = props;
  return {
    ...props,
    ...(handleKeyDown && { handleKeyDown: (view, event) => handleKeyDown(canonical(view), event) }),
    ...(handlePaste && {
      handlePaste: (view, event, slice) => handlePaste(canonical(view), event, slice),
    }),
    ...(handleDrop && {
      handleDrop: (view, ...rest) => handleDrop(canonical(view), ...rest),
    }),
    ...(handleDOMEvents && {
      handleDOMEvents: canonicalEvents(handleDOMEvents, canonical),
    }),
  };
}

/**
 * The pages' states as a store, for the chrome that follows them (`useEditorPages`): each state the
 * pages take, outside React; null in the web layout.
 */
export function usePagesStore(paged: PagedEditor | null): ShownStore<EditorState | null> {
  return useMemo(() => {
    const latest = () => paged?.projection.projection ?? null;
    return {
      get: latest,
      drawn: latest,
      subscribe: (listener) => (paged ? paged.onState(() => listener()) : () => undefined),
    };
  }, [paged]);
}
