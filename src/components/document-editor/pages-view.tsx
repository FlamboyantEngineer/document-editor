// The pages in a plain ProseMirror view (DOCE-EDITOR-1.8): in page layout the editor draws the
// projection's pages with prosemirror-view, not React, so a keystroke redraws the blocks it changed
// and nothing else. React draws only the host's node views, through portals. The view tells the
// engine's events as the engine host does: once mounted, after each state it shows, and, for a
// state its own transaction made, the selection and the update.

import type { RichTextEngineEvents } from '@flamboyantengineer/ui-components/rich-text-editor';
import type { EditorState, Transaction } from 'prosemirror-state';
import { type DirectEditorProps, EditorView } from 'prosemirror-view';
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DomAttributes } from '../../model/schema/dom-attributes.js';
import { drawKeepingSelection, readDomSelection } from '../../utils/dom-selection.js';
import { isFunction } from '../../utils/value-guards.js';
import { canvasPageView, type DocumentRendering } from './canvas-page-view.js';
import type { DocumentEditorProps } from './document-editor.js';
import { createHeldKeys, type HeldKeys, inputWaits } from './held-keys.js';
import { type HostNodeViews, useHostNodeViews } from './host-node-views.js';
import { hideFromSelectionRead } from './selection-read.js';
import { insertTypedText } from './typed-text.js';
import type { PagedEditor } from './use-paged-projection.js';

/** What the pages view reads of the projection: its latest state, what it receives, and its states as told. */
type ShownPages = Pick<PagedEditor, 'onState'> & {
  readonly projection: Pick<PagedEditor['projection'], 'projection' | 'receive'>;
};

type EngineEvents = Omit<RichTextEngineEvents, 'props' | 'dispatchTransaction'>;
type ViewProps = NonNullable<RichTextEngineEvents['props']>;

/** How the pages view draws its pages. */
interface PagesDrawing {
  /** The host's React node views. */
  readonly nodeViews?: HostNodeViews | undefined;
  /** How the pages are painted; `html-canvas` paints each page into a canvas (DOCE-EDITOR-1.9). */
  readonly rendering?: DocumentRendering | undefined;
}

/** What the pages view draws and tells. */
interface PagesViewProps {
  /** The projection and the state of it to show. */
  readonly paged: ShownPages;
  /** The engine's events, for the projection (`useProjectionEvents`). */
  readonly events: EngineEvents;
  /** The editor's view props, their handlers on the canonical view (`canonicalViewProps`). */
  readonly viewProps: ViewProps;
  /** The attributes of the document element: its hook classes, role and labels. */
  readonly attributes: Readonly<Record<string, string>>;
  /** How the pages are drawn: the host's React node views, and how they are painted. */
  readonly drawing: PagesDrawing;
}

// How the view's own props reach the pages: the dispatch that sends every transaction to the
// projection, and what brings the view up to the projection's latest state before input acts.
interface ViewTies {
  readonly dispatch: (this: EditorView, tr: Transaction) => void;
  readonly catchUp: (view: EditorView) => void;
  /** Inserts a key's typed text (`insertTypedText`); whether it did. */
  readonly typed: (view: EditorView, event: InputEvent) => boolean;
}

// The view's props: the editor's, the document element's attributes over theirs, the host's node
// views, and the ties to the projection. Typed text, which the view inserts itself, acts on the
// projection's latest state, which the host may have moved, as by rewriting the text before into a
// suggestion, before React draws it.
function directProps(
  { viewProps, attributes }: Pick<PagesViewProps, 'viewProps' | 'attributes'>,
  nodeViews: DirectEditorProps['nodeViews'],
  { dispatch, catchUp, typed }: ViewTies,
): Omit<DirectEditorProps, 'state'> {
  const own = viewProps.attributes && !isFunction(viewProps.attributes) ? viewProps.attributes : {};
  const handlers = viewProps.handleDOMEvents;
  return {
    ...viewProps,
    attributes: { ...own, ...attributes },
    nodeViews: nodeViews ?? {},
    handleDOMEvents: {
      ...handlers,
      beforeinput(view, event) {
        catchUp(view);
        return handlers?.beforeinput?.(view, event) === true || typed(view, event);
      },
    },
    dispatchTransaction: dispatch,
  };
}

// The view on the pages' element, hidden from React's selection read (DOCE-EDITOR-1.10).
function mountView(element: HTMLElement, props: DirectEditorProps) {
  const view = new EditorView({ mount: element }, props);
  const showToSelectionRead = hideFromSelectionRead(view.dom);
  return {
    view,
    destroy: () => {
      showToSelectionRead();
      view.destroy();
    },
  };
}

// Shows a state on the pages, and tells the events of it as the engine host would.
function showState(
  view: EditorView,
  state: EditorState,
  {
    byTransaction,
    events,
    held,
  }: { byTransaction: boolean; events: PagesViewProps['events']; held: HeldKeys },
) {
  // A state taken without drawing it is drawn from the one drawn last (DOCE-EDITOR-1.11).
  const before = held.release(view) ?? view.state;
  if (before === state) return;
  // A state the writer did not make keeps a click's caret the view has not read yet.
  if (byTransaction) view.updateState(state);
  else drawKeepingSelection(view, () => view.updateState(state));
  events.afterCommit?.(view);
  if (!byTransaction) return;
  if (!state.selection.eq(before.selection)) events.onSelectionChange?.(state.selection, view);
  events.onUpdated?.(view, before);
}

/**
 * The document element's attributes on the pages view, as the engine's content element has them,
 * with the editor's hook class of it.
 */
export function useContentAttributes(
  props: Pick<DocumentEditorProps, 'editable' | 'aria-label' | 'aria-labelledby'>,
  hook: string | undefined,
): Readonly<Record<string, string>> {
  const { editable = true } = props;
  const label = props['aria-label'];
  const labelledBy = props['aria-labelledby'];
  return useMemo(() => {
    const attributes: DomAttributes = {
      class: `${CONTENT_CLASS} ${hook ?? ''}`,
      role: 'textbox',
      'aria-multiline': 'true',
    };
    if (!editable) attributes['aria-readonly'] = 'true';
    if (label) attributes['aria-label'] = label;
    if (labelledBy) attributes['aria-labelledby'] = labelledBy;
    return attributes;
  }, [editable, label, labelledBy, hook]);
}

// The engine's own class on its content element, which the pages view keeps.
const CONTENT_CLASS = 'ui-rich-text-engine-content';

// Shows each projection state the pages take as they take it, outside React, and the latest
// when the pages start.
function useShownStates(
  paged: ShownPages,
  {
    viewRef,
    show,
    receiving,
  }: {
    viewRef: RefObject<EditorView | null>;
    show: (view: EditorView, state: EditorState, byTransaction: boolean) => void;
    receiving: RefObject<boolean>;
  },
) {
  // A state the pages are told of may be one they have since moved past, as when the view read a
  // key's caret meanwhile: drawing that state would put the older caret back, and the next key
  // would act there (DOCE-PAGINATION-7.25). The pages show the projection's latest state, which
  // holds every selection the view has sent it.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view) show(view, paged.projection.projection, false);
    return paged.onState(() => {
      const shown = viewRef.current;
      if (shown && !receiving.current) show(shown, paged.projection.projection, false);
    });
  }, [paged, show, viewRef, receiving]);
}

// The view's ties to the projection, and how it shows a state: each transaction goes to the
// projection, whose state the view then shows, except a typed key's while more keys wait, which it
// takes without drawing (DOCE-EDITOR-1.11); typed text acts on the projection's latest state.
function tieView(first: PagesViewProps) {
  // The latest props, which the editor follows after each render.
  let latest = first;
  const props = () => latest;
  const follow = (next: PagesViewProps) => {
    latest = next;
  };
  const held = createHeldKeys((view) => show(view, props().paged.projection.projection, true));
  const show = (view: EditorView, state: EditorState, byTransaction: boolean) =>
    showState(view, state, { byTransaction, events: props().events, held });
  // While the view's own transaction is received, which shows its state after; while a key's
  // typed text is inserted.
  const receiving = { current: false };
  let typing = false;
  function dispatch(this: EditorView, tr: Transaction) {
    const { paged: current, events } = props();
    events.onTransaction?.(tr, this);
    const holding = typing && inputWaits(this);
    receiving.current = true;
    try {
      current.projection.receive(tr);
    } finally {
      receiving.current = false;
    }
    if (holding) held.hold(this, current.projection.projection);
    else show(this, current.projection.projection, true);
  }
  const ties: ViewTies = {
    dispatch,
    catchUp(view) {
      // The selection the browser shows goes first, so drawing the latest state keeps it.
      readDomSelection(view);
      const { projection: current } = props().paged.projection;
      if (view.state.doc !== current.doc) show(view, current, false);
    },
    typed(view, event) {
      typing = true;
      try {
        return insertTypedText(view, event);
      } finally {
        typing = false;
      }
    },
  };
  return { ties, show, held, receiving, props, follow };
}

/** The projection's pages in a plain view, the host's node views drawn by React into it. */
export function PagesView(props: PagesViewProps) {
  const { paged } = props;
  const { projection } = paged;
  const mount = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const host = useHostNodeViews(props.drawing.nodeViews);
  const canvas = props.drawing.rendering === 'html-canvas';
  // The host's node views over the page's, so a host that draws pages itself keeps them.
  const shownViews = useMemo(
    () => (canvas ? { page: canvasPageView, ...host.nodeViews } : host.nodeViews),
    [canvas, host.nodeViews],
  );
  const tied = useState(() => tieView(props))[0];
  const { ties, show, held, receiving } = tied;
  useLayoutEffect(() => {
    tied.follow(props);
  });
  const nodeViews = useRef(shownViews);
  useLayoutEffect(() => {
    nodeViews.current = shownViews;
  });
  useLayoutEffect(() => {
    const element = mount.current;
    if (!element) return undefined;
    const { view, destroy } = mountView(element, {
      state: projection.projection,
      ...directProps(tied.props(), nodeViews.current, ties),
    });
    viewRef.current = view;
    const unwatch = held.watch(view);
    return () => {
      unwatch();
      viewRef.current = null;
      tied.props().events.onUnmounted?.();
      destroy();
    };
  }, [projection, tied, ties, held]);
  // The view is told mounted after the commit's other effects, and unmounted before them, so the
  // engine's view it takes over from, or hands over to, goes first and comes after.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const { events } = tied.props();
    events.afterCommit?.(view);
    events.onMounted?.(view);
  }, [projection, tied]);
  const { viewProps, attributes } = props;
  useLayoutEffect(() => {
    viewRef.current?.setProps(directProps({ viewProps, attributes }, shownViews, ties));
  }, [viewProps, attributes, shownViews, ties]);
  useShownStates(paged, { viewRef, show, receiving });
  return (
    <>
      <div ref={mount} />
      {host.portals}
    </>
  );
}
