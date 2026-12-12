// The editor's engine plumbing: the dispatch body that turns changes into suggestions and commits
// proofing results on the latest state, the engine's events kept stable across the host's renders,
// and the view props that read the browser's selection before keys and bind the find key.

import type { RichTextEngineEvents } from '@flamboyantengineer/ui-components/rich-text-editor';
import type { EditorState, Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type ComposesAtCaret, compositionStartEvents } from '../../engine/composition-start.js';
import { controlledDispatch, publishReceipts } from '../../engine/dispatch-receipt.js';
import { getProofingUpdate, getReviewChange } from '../../engine/index.js';
import { writerChange } from '../../engine/writer-change.js';
import { readDomSelection } from '../../utils/dom-selection.js';
import { createCommittedChanges } from './committed-changes.js';
import type { DocumentEditorProps } from './document-editor.js';
import { suggestionAuthor } from './suggestion-policy.js';
import { getContentChangeCause, isContentChange } from './use-host-events.js';

/** What the plumbing reads of the editor's props. */
type EnginePlumbingProps = Pick<
  DocumentEditorProps,
  | 'onStateChange'
  | 'events'
  | 'onContentChange'
  | 'onReviewChange'
  | 'capabilities'
  | 'isEditable'
  | 'isSuggesting'
  | 'author'
  | 'host'
>;

type DispatchBody = NonNullable<RichTextEngineEvents['dispatchTransaction']>;

const applyDirect = (_tr: Transaction, commit: () => void) => commit();

// The dispatch body. A transaction that only brings proofing results commits on the latest state,
// which the view may not show yet. Each local change is made as `writerChange` makes it, as a
// suggestion while suggesting, or refused with why in its place; the host's own body, if any, then
// decides what commits. The writer may change another writer's suggestion when they may both edit
// and decide (DOCE-SUGGESTIONS-1.15).
export function useDispatchBody(
  props: EnginePlumbingProps,
  applyChange: ReturnType<typeof createCommittedChanges>['apply'],
): DispatchBody {
  const { events, onStateChange, capabilities, isEditable = true, isSuggesting = false } = props;
  const suggesting = isEditable && isSuggesting;
  const author = suggestionAuthor(props);
  const body = events?.dispatchTransaction;
  const decides = (capabilities?.edit ?? true) && (capabilities?.decide ?? true);
  return useMemo(
    () => (tr, view, commit) => {
      const update = getProofingUpdate(tr);
      if (update) {
        onStateChange(update);
        return;
      }
      const made = writerChange(tr, view.state, { suggesting, author, decides });
      controlledDispatch(tr, made);
      if (!body) {
        applyChange(made, () => commit.applyDefault(made));
        return;
      }
      // The host's default commit applies the change it was given. The engine's own default
      // would commit the original transaction, bypassing a suggestion or a refusal.
      let committed = false;
      const commitOnce = (accepted: Transaction, apply: () => void) => {
        if (committed) return;
        committed = true;
        applyChange(accepted, apply);
      };
      body(made, view, {
        applyDefault(accepted = made) {
          if (accepted.before.eq(view.state.doc))
            commitOnce(accepted, () => commit.applyDefault(accepted));
        },
        applyState(next) {
          commitOnce(made, () => commit.applyState(next));
        },
      });
    },
    [suggesting, author, body, onStateChange, decides, applyChange],
  );
}

// Before a key or typed text acts, the view takes the selection the browser shows (DOCE-EDITOR-1.4).
function readSelectionFirst(view: EditorView): boolean {
  readDomSelection(view);
  return false;
}

const READ_SELECTION_FIRST = {
  keydown: readSelectionFirst,
  beforeinput: readSelectionFirst,
};

/**
 * The selection read first, and the selections `scope` names deleted before an input method
 * composes over them (`compositionStartEvents`).
 */
function readCompositionSelectionFirst(scope: ComposesAtCaret) {
  const composing = compositionStartEvents(scope);
  return {
    ...READ_SELECTION_FIRST,
    ...composing,
    beforeinput(view: EditorView, event: InputEvent) {
      readSelectionFirst(view);
      return composing.beforeinput(view, event);
    },
  };
}

const READ_COMPOSITION_SELECTION_FIRST = readCompositionSelectionFirst('any');
const READ_TEXT_COMPOSITION_SELECTION_FIRST = readCompositionSelectionFirst('not-cells');

/**
 * The events that read the selection first, and delete a selection an input method composes over:
 * while suggesting any (DOCE-SUGGESTIONS-3.9), else any but selected cells (DOCE-EDITING-2.16).
 */
export function selectionFirstEvents(editable: boolean, suggesting: boolean) {
  if (!editable) return READ_SELECTION_FIRST;
  return suggesting ? READ_COMPOSITION_SELECTION_FIRST : READ_TEXT_COMPOSITION_SELECTION_FIRST;
}

type EngineEvents = NonNullable<EnginePlumbingProps['events']>;

/**
 * The engine's events as the editor keeps them: `onMounted` may name the view the host is shown,
 * such as the canonical view over a projection, beside the view the engine mounted.
 */
export type EngineViewEvents = Omit<EngineEvents, 'onMounted'> & {
  onMounted(view: EditorView, shown?: EditorView): void;
};

/** The transactions the engine applies, for the parts of the editor that follow them. */
export interface TransactionFeed {
  /** Calls `listener` with each transaction until the returned function is called. */
  subscribe(listener: (tr: Transaction) => void): () => void;
}

function createTransactionFeed() {
  const listeners = new Set<(tr: Transaction) => void>();
  return {
    feed: {
      subscribe: (listener: (tr: Transaction) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } satisfies TransactionFeed,
    publish: (tr: Transaction) => {
      for (const listener of listeners) listener(tr);
    },
  };
}

// The caller's events, with the engine's view kept for the chrome that acts on it, and the feed of
// its transactions.

/** The host's notifications of changes, as the engine's view calls them. */
type ChangeNotifications = Pick<
  DocumentEditorProps,
  'onContentChange' | 'onReviewChange' | 'onStateChange' | 'state'
>;

export function useEngineView(
  events: EnginePlumbingProps['events'],
  notifications: ChangeNotifications,
  tap?: (tr: Parameters<NonNullable<RichTextEngineEvents['onTransaction']>>[0]) => void,
) {
  const [view, setView] = useState<EditorView | null>(null);
  const [{ feed, publish }] = useState(createTransactionFeed);
  // The host's latest events, behind handlers that keep their identity: a new events object on
  // each of the host's renders would otherwise give the view new props, which redraws its
  // selection over a caret the browser has placed and not reported yet.
  const { onContentChange, onReviewChange, onStateChange, state } = notifications;
  const latest = useRef({ events, tap });
  useEffect(() => {
    latest.current = { events, tap };
  }, [events, tap]);
  const [commits] = useState(createCommittedChanges);
  useLayoutEffect(() => {
    publishReceipts(state, true);
    commits.publish(state, (tr) => {
      if (onContentChange && isContentChange(tr)) onContentChange(tr, getContentChangeCause(tr));
      const change = onReviewChange && getReviewChange(tr);
      if (change) onReviewChange(change, tr);
    });
  }, [commits, state, onContentChange, onReviewChange]);
  const reportsChanges = Boolean(onContentChange || onReviewChange);
  const sendState = useMemo<DocumentEditorProps['onStateChange']>(
    () => (reportsChanges ? (update) => onStateChange(commits.track(update)) : onStateChange),
    [commits, onStateChange, reportsChanges],
  );
  const withView = useMemo<EngineViewEvents>(
    () => ({
      onTransaction: (tr, current) => {
        latest.current.events?.onTransaction?.(tr, current);
        latest.current.tap?.(tr);
        publish(tr);
      },
      onSelectionChange: (selection, current) =>
        latest.current.events?.onSelectionChange?.(selection, current),
      onUpdated: (current, previous) => latest.current.events?.onUpdated?.(current, previous),
      afterCommit: (current) => latest.current.events?.afterCommit?.(current),
      onMounted: (mounted, shown = mounted) => {
        setView(mounted);
        latest.current.events?.onMounted?.(shown);
      },
      onUnmounted: () => {
        setView(null);
        latest.current.events?.onUnmounted?.();
      },
    }),
    [publish],
  );
  return {
    view,
    events: withView,
    transactions: feed,
    applyChange: reportsChanges ? commits.apply : applyDirect,
    trackCommit: reportsChanges ? commits.track : undefined,
    sendState,
  };
}

/**
 * Renders nothing; placed before the engine, it has the view take the selection the browser shows
 * and has not reported yet before the engine draws a render that keeps the state, such as one for
 * the pages settling: the engine would draw the state's selection back over one a key extended a
 * moment before (DOCE-EDITOR-1.4). A render with a new state draws that state's selection. While
 * the pages draw themselves (`state` null), every render keeps the state the pages show.
 */
export function SelectionFirst({
  view,
  state,
}: {
  readonly view: EditorView | null;
  readonly state: EditorState | null;
}): null {
  const drawn = useRef(state);
  useLayoutEffect(() => {
    const kept = drawn.current === state;
    drawn.current = state;
    if (kept && view) readDomSelection(view);
  });
  return null;
}
