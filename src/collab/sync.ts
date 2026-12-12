// The editor state kept in sync with a shared Yjs document (`@y/y` 14), with no fork of a binding
// and no room server: the host hands in the document its provider keeps. The binding runs as a
// plugin view, so it works on the canonical state of the paged layout, whose plugin views run on a
// view of that state, as on any editor view.

import type { Doc, Type } from '@y/y';
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isReviewOnlyChange } from '../engine/review-changes.js';
import { isDerivedTransaction } from '../engine/transaction-kind.js';
import type { RoomOrigin } from '../host/session-adapters.js';
import { transactionMeta } from '../utils/transaction-meta.js';
import { keepElementIndexesThrough } from './element-index.js';
import { holdDuringGestures } from './gesture-hold.js';
import { readHistoryChange } from './history-sends.js';
import { resolveRoomScope, type RoomScope } from './room-scope.js';
import {
  type Binding,
  type BindingSource,
  bindView,
  type LocalSteps,
  type RoomSyncChange,
} from './sync-binding.js';
import { asError } from './sync-observer.js';

/** How an editor joins a shared document. */
export interface RoomSyncOptions {
  /** The shared document, such as a room provider's; the document is its `content` type. */
  doc: Doc;
  /** Shared handles for an embedded document field. */
  scope?: RoomScope | undefined;
  /**
   * Whether a Yjs transaction origin is another person's, such as the provider's own origin.
   * Changes with other origins, but for the editor's own and its undo manager's, are the host's
   * system changes. Every origin is remote by default.
   */
  isRemoteOrigin?: ((origin: RoomOrigin) => boolean) | undefined;
  /**
   * Runs the application of changes from the shared document, once for a burst of them. Runs it
   * at the end of the current task by default (`queueMicrotask`).
   */
  schedule?: ((run: () => void) => void) | undefined;
  /**
   * Told once of a shared document the schema cannot read, such as one with a block of a newer
   * schema, as the plugin stops taking and sending changes. Throws the error by default.
   */
  onUnreadable?: ((error: Error) => void) | undefined;
  /**
   * Whether the reader may change the content directly. Only then does the editor repair what
   * other writers' changes left (DOCE-COLLAB-4.10, 4.11); a suggester, a commenter or a reader
   * repairs none of them, so a room's guard never refuses a repair.
   * True by default.
   */
  mayEdit?: (() => boolean) | undefined;
}

/** A sync plugin's shared document and the origins of the changes it makes there. */
export interface RoomSync {
  readonly doc: Doc;
  readonly scope: RoomScope;
  /** The shared type that holds the document. */
  readonly type: Type;
  /** The origin of the editor's own changes: the one its undo manager tracks. */
  readonly origin: object;
  /** The origin of changes the binding makes for the editor, such as derived writes. */
  readonly derivedOrigin: object;
  /** Whether an editor view is bound, so the editor's changes reach the shared document. */
  readonly bound: boolean;
  /** Applies the changes from the shared document that wait for the scheduler, at once. */
  flush(): void;
}

export type { RoomSyncChange, RoomSyncChangeKind } from './sync-binding.js';

const collabSyncKey = new PluginKey<LocalSteps>('collab-sync');
const changeMeta = transactionMeta<RoomSyncChange>(collabSyncKey);

const syncs = new WeakMap<Plugin, RoomSync>();

const NOT_TRACKING: LocalSteps = {
  base: null,
  steps: [],
  own: true,
  review: [],
  history: undefined,
};

// Whether a transaction is the editor's own change, which the reader's undo takes back: neither one
// the binding applied from the shared document, one derived from changes (`isDerivedTransaction`)
// nor a review-only change, which the comments store keeps (DOCE-COMMENTS-2.42).
const isOwnChange = (tr: Transaction, review: boolean) =>
  tr.getMeta(collabSyncKey) === undefined && !isDerivedTransaction(tr) && !review;

// The local steps after a transaction, from the document the shared document last agreed with, so
// those the binding has not sent yet can be moved after changes that reach the editor first.
function tracked(tr: Transaction, value: LocalSteps, binding: Binding): LocalSteps {
  const isReview = isReviewOnlyChange(tr);
  const own = isOwnChange(tr, isReview);
  const review = tr.steps.map(() => isReview);
  // Whether every own change is the undo plugin's undo, or every one its redo (DOCE-COLLAB-6.11).
  const marked = readHistoryChange(tr);
  const history = (was: LocalSteps['history']) =>
    !own ? was : was === undefined || was === marked ? marked : null;
  if (binding.confirmed === tr.before) {
    const steps = tr.steps;
    return {
      base: tr.before,
      steps,
      own,
      review,
      history: history(undefined),
    };
  }
  if (value.base === null) return value;
  return {
    base: value.base,
    steps: [...value.steps, ...tr.steps],
    own: value.own || own,
    review: [...value.review, ...review],
    history: history(value.history),
  };
}

// Binds a view, or tells of a shared document the schema cannot read as it joins.
function join(view: EditorView, source: BindingSource): Binding | null {
  try {
    return bindView(view, source);
  } catch (error) {
    source.onUnreadable(asError(error));
    return null;
  }
}

/**
 * A plugin that keeps the editor's document and the shared document the same, both ways (decision
 * D30). Changes from the shared document reach the editor in one transaction per burst, marked
 * remote (`markRemote`) unless the host's `isRemoteOrigin` says otherwise, and out of the history.
 */
export function createRoomSync({
  doc,
  scope,
  isRemoteOrigin = () => true,
  // Called as a function of its own: the platform's `queueMicrotask` throws when called on another
  // object, as the binding calls its source's scheduler.
  schedule = (run) => queueMicrotask(run),
  onUnreadable = (error) => {
    throw error;
  },
  mayEdit,
}: RoomSyncOptions): Plugin<LocalSteps> {
  const resolved = resolveRoomScope(doc, scope);
  const type = resolved.content;
  const origin = { collabSync: 'local' };
  const derivedOrigin = { collabSync: 'derived' };
  let binding: Binding | null = null;
  // Once the schema could not read the shared document no view binds again: the editor would take
  // or send changes of a document it does not show.
  let unreadable = false;
  const stop = (error: Error) => {
    unreadable = true;
    onUnreadable(error);
  };
  const plugin: Plugin<LocalSteps> = new Plugin<LocalSteps>({
    key: collabSyncKey,
    // Kept out of the state the paged layout lays out from, which would replay changes again.
    measured: false,
    state: {
      init: () => NOT_TRACKING,
      // The steps since the document the shared document last agreed with, so local changes the
      // binding has not sent yet can be moved after changes that reach the editor first.
      apply: (tr, value) => {
        if (!tr.docChanged || !binding) return value;
        // Carets convert through the editor's document by element ids (DOCE-COLLAB-4.9).
        keepElementIndexesThrough(tr);
        return tracked(tr, value, binding);
      },
    },
    view(view) {
      // One view at a time takes the shared document's changes: a second binding would replay
      // each change on a document that already holds it.
      if (binding || unreadable) return {};
      const hold = holdDuringGestures(view, () => binding?.flush());
      const bound = join(view, {
        doc,
        type,
        origin,
        derivedOrigin,
        isRemoteOrigin,
        schedule,
        held: hold.held,
        onUnreadable: (error) => {
          hold.destroy();
          stop(error);
        },
        mayEdit,
        tag: (tr, change) => changeMeta.set(tr, change),
        tracked: (state) => collabSyncKey.getState(state) ?? NOT_TRACKING,
      });
      if (!bound) return {};
      binding = bound;
      return {
        update: () => bound.update(),
        destroy() {
          hold.destroy();
          // A view that now shows a state without this plugin, such as one bound to a reloaded
          // shared document, has nothing left to send here.
          try {
            bound.destroy(view.state.plugins.includes(plugin));
          } finally {
            if (binding === bound) binding = null;
          }
        },
      };
    },
  });
  syncs.set(plugin, {
    doc,
    scope: resolved,
    type,
    origin,
    derivedOrigin,
    get bound() {
      return binding !== null;
    },
    flush: () => binding?.flush(),
  });
  return plugin;
}

/** The sync plugin's shared document and origins, when the state runs one (`createRoomSync`). */
export function getRoomSync(state: { readonly plugins: readonly Plugin[] }): RoomSync | null {
  const plugin = state.plugins.find((each) => syncs.has(each));
  return plugin ? (syncs.get(plugin) ?? null) : null;
}

/** What a transaction the sync plugin applied from the shared document brings; `null` otherwise. */
export function readRoomSyncChange(tr: Transaction): RoomSyncChange | null {
  return changeMeta.get(tr) ?? null;
}
