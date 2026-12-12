// What a room-mode session reads and writes in its room's shared document: the content the editor
// binds to and the template pin in the `meta` type (docs/collaboration.md). The room entry loads the binding
// and its realtime peers before opening any connections (DOCE-SESSION-3.1).

import { Doc, type Transaction, type Type, type YEvent } from '@y/y';
import type { Node as ProseMirrorNode, Schema } from 'prosemirror-model';
import { type EditorState, Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import {
  type AwarenessPresenceOptions,
  createAwarenessPresence,
  type PresenceAwareness,
} from '../collab/awareness.js';
import { readContent, writeContent } from '../collab/delta.js';
import { diffNodes } from '../collab/diff.js';
import { applyDocumentChange } from '../collab/flow-settle.js';
import { readRefused, type RefusedReading } from '../collab/refused-content.js';
import { createRoomScope, resolveRoomScope, type RoomScope } from '../collab/room-scope.js';
import { createRoomSync, getRoomSync } from '../collab/sync.js';
import { rebaseUnboundSend } from '../collab/sync-send-rebase.js';
import { tablesOf } from '../collab/table-diff.js';
import { createRoomUndo } from '../collab/undo.js';
import { createPresence } from '../engine/presence.js';
import { replaceDocumentContent } from '../engine/replace-document-content.js';
import { isLocalEdit, markRemote } from '../engine/transaction-kind.js';
import type { RoomConnection, RoomOrigin, RoomReload } from '../host/session-adapters.js';
import type { TemplatePin } from '../model/format/template-format.js';
import { isFields, isFunction, isNumber, isString } from '../utils/value-guards.js';
import { keepRoomSelection } from './room-selection.js';

const TEMPLATE_ATTR = 'template';

/** A room's shared document, as a session uses it. */
export interface RoomBinding {
  /** The shared document this binding's plugins read and write. */
  readonly shared: Doc;
  readonly bound: boolean;
  /** Whether the state runs this binding's sync plugin. */
  owns(state: EditorState): boolean;
  /** The document the room holds, or null while it holds none; throws on one it cannot read. */
  content(): ProseMirrorNode | null;
  /**
   * The plugins that keep the editor and the room the same, with the writer's own undo, and the
   * other people in the room with their carets and selections.
   */
  readonly plugins: readonly Plugin[];
  /** The template the room's document pins, or null for the base template. */
  pin(): TemplatePin | null;
  /**
   * Pins a template for every reader; given `move`, also writes the room's content as `move` gives
   * it from what the room holds, in the same change, so no reader sees one without the other.
   */
  setPin(pin: TemplatePin | null, move?: (held: ProseMirrorNode) => ProseMirrorNode | null): void;
  /** Calls `onPin` whenever another writer pins another template, until the returned function. */
  followPin(onPin: (pin: TemplatePin | null) => void): () => void;
  /**
   * The state on the content the room holds now, while no editor is bound to keep the two the
   * same: the state itself when an editor is bound or it holds that content already.
   */
  held(state: EditorState): EditorState;
  /** Commits a controlled state the bound editor may not have rendered yet. */
  commit(state: EditorState): boolean;
  /** Applies queued changes from the shared document. */
  flush(state: EditorState): void;
  /**
   * Writes the state as a local change, rebased from `base` when given, and takes edits received
   * during the send. A bound editor keeps the state and the room in sync itself.
   */
  write(state: EditorState, base?: EditorState): EditorState;
  /**
   * The content of a reload's previous document, with and without the insertions the room
   * refused (`RoomReload.refused`), or null when the reload does not name them.
   */
  refused(reload: RoomReload<Doc>): RefusedReading | null;
}

/** A room connection whose document is a Y.Doc of `@y/y` and whose awareness, if any, presence uses. */
export type SharedConnection = RoomConnection<Doc, PresenceAwareness | null | undefined>;

// Whether a connection's awareness is one presence can use: none, or a `@y/protocols` awareness.
const isAwareness = (value: unknown): value is PresenceAwareness | null | undefined =>
  value === null ||
  value === undefined ||
  (isFields(value) &&
    isNumber(value.clientID) &&
    isFunction(value.getStates) &&
    isFunction(value.setLocalStateField) &&
    isFunction(value.on) &&
    isFunction(value.off));

/**
 * Whether a host's room connection holds a Y.Doc of `@y/y`, the library's own copy, and an
 * awareness presence can use, so the session can bind to it.
 */
export const isSharedConnection = (connection: RoomConnection): connection is SharedConnection =>
  connection.doc instanceof Doc && isAwareness(connection.awareness);

// Whether a stored value is a template pin: a template's id, with its revision or none.
const isPin = (value: unknown): value is TemplatePin =>
  isFields(value) &&
  isString(value.id) &&
  (value.revision === undefined || value.revision === null || isString(value.revision));

// A pin read from the room must not give the reader ownership of the shared value.
function readPin(meta: Type): TemplatePin | null {
  const value: unknown = meta.getAttr(TEMPLATE_ATTR);
  return isPin(value) ? { ...value } : null;
}

function followPin(meta: Type, origin: RoomOrigin, onPin: (pin: TemplatePin | null) => void) {
  let following = true;
  const observer = (_event: YEvent<Type>, tr: Transaction) => {
    if (tr.origin !== origin) onPin(readPin(meta));
  };
  meta.observe(observer);
  return () => {
    if (!following) return;
    following = false;
    meta.unobserve(observer);
  };
}

/** How a session binds to its room. */
interface RoomBindingOptions {
  scope?: RoomScope | undefined;
  fieldKey?: string | undefined;
  schema: Schema;
  isRemoteOrigin: (origin: RoomOrigin) => boolean;
  /** Whether the reader may change the content directly, so their editor repairs others' changes. */
  mayEdit?: (() => boolean) | undefined;
  canWrite: () => boolean;
  active: () => boolean;
  /** The room's awareness, a `@y/protocols` awareness, when the connection has one. */
  awareness: SharedConnection['awareness'];
  /** The reader as the others see them, and the page's lifecycle (DOCE-SESSION-3.9). */
  presence: Omit<AwarenessPresenceOptions, 'awareness'>;
  /** Told once when the room comes to hold what the schema cannot read (DOCE-COLLAB-4.7). */
  onUnreadable: <E>(error: E) => void;
}

// Presence through the room's awareness, when the connection has one.
function presencePlugins({ awareness, presence }: RoomBindingOptions) {
  if (!awareness) return [];
  return [createPresence(), createAwarenessPresence({ ...presence, awareness })];
}

// The state with the room's content in place of its own, as the editor takes it when it binds.
function withContent(state: EditorState, content: ProseMirrorNode): EditorState {
  const tr = state.tr.replaceWith(0, state.doc.content.size, content.content);
  for (const [key, value] of Object.entries(content.attrs)) tr.setDocAttribute(key, value);
  return state.apply(markRemote(tr).setMeta('addToHistory', false));
}

function guardedSync({ doc, scope }: { doc: Doc; scope: RoomScope }, options: RoomBindingOptions) {
  const { isRemoteOrigin, mayEdit } = options;
  // Once the editor stopped on content the schema cannot read, the session neither reads the
  // room's content nor writes over it.
  let unreadable = false;
  const onUnreadable = <E>(error: E) => {
    unreadable = true;
    options.onUnreadable(error);
  };
  const plugin = createRoomSync({
    doc,
    scope,
    isRemoteOrigin,
    onUnreadable,
    mayEdit,
    // A remote pin can replace this binding before its scheduled body replay.
    schedule: (replay) =>
      queueMicrotask(() => {
        if (options.active()) replay();
      }),
  });
  // A view may still dispatch in the same turn in which its session becomes read-only.
  let mounted: EditorView | null = null;
  const gate = new Plugin({
    view: (view) => {
      mounted ??= view;
      return {
        destroy: () => {
          if (mounted === view) mounted = null;
        },
      };
    },
    filterTransaction: (tr) => !isLocalEdit(tr) || options.canWrite(),
  });
  const sync = getRoomSync({ plugins: [plugin] });
  // A controlled editor may render after the session has committed a state. Ask the
  // canonical view to send that state now, before closing or retiring a draft choice.
  const commit = (state: EditorState) => {
    if (unreadable || !state.plugins.includes(plugin)) return false;
    if (!sync?.bound) return true;
    const view = mounted;
    if (!view) return false;
    if (!view.state.doc.eq(state.doc)) {
      view.dispatch(replaceDocumentContent(view.state, state.doc));
      if (!view.state.doc.eq(state.doc)) return false;
    }
    sync.flush();
    return !unreadable;
  };
  return { plugin, gate, sync, commit, unreadable: () => unreadable };
}

/** Binds a session to a room's shared document, a Y.Doc of `@y/y`. */
export function bindRoom(doc: Doc, options: RoomBindingOptions): RoomBinding {
  const { schema } = options;
  const scope = resolveRoomScope(doc, options.scope ?? createRoomScope(doc, options.fieldKey));
  const { meta } = scope;
  const origin = { session: 'template' };
  const content = () => readContent(schema, scope.content);
  const applyChange = (before: ProseMirrorNode, after: ProseMirrorNode) =>
    applyDocumentChange(
      scope.content,
      schema,
      diffNodes(before, after, { tables: tablesOf(scope.content), shared: scope.content }),
    );
  const pinHeld = () => readPin(meta);
  const { plugin, gate, sync, commit, unreadable } = guardedSync({ doc, scope }, options);
  const owns = (state: EditorState) => state.plugins.includes(plugin);
  // An unbound state's room content: null for an empty room, undefined when the session cannot
  // read or write on the state's behalf.
  const heldFor = (state: EditorState) => {
    if (!owns(state) || sync?.bound || unreadable()) return undefined;
    try {
      return content();
    } catch {
      return undefined;
    }
  };
  const heldState = (state: EditorState) => {
    const held = heldFor(state);
    if (!held || held.eq(state.doc)) return state;
    return keepRoomSelection(withContent(state, held), state.selection);
  };
  return {
    shared: doc,
    get bound() {
      return sync?.bound ?? false;
    },
    owns,
    content,
    commit,
    flush: (state) => {
      if (!unreadable() && owns(state)) sync?.flush();
    },
    held: heldState,
    write: (state, base) => {
      const held = heldFor(state);
      if (held === undefined || held?.eq(state.doc)) return state;
      const next = held && base ? rebaseUnboundSend(base.doc, state.doc, held) : state.doc;
      if (!held?.eq(next))
        doc.transact(() => {
          if (held) applyChange(held, next);
          else writeContent(scope.content, next);
        });
      return heldState(state);
    },
    refused: (reload) =>
      readRefused(reload, (other) => readContent(schema, resolveRoomScope(other, scope).content)),
    plugins: [
      ...presencePlugins({
        ...options,
        presence: { ...options.presence, field: scope.presence || undefined },
      }),
      gate,
      plugin,
      createRoomUndo({ canWrite: options.canWrite }),
    ],
    pin: pinHeld,
    setPin: (pin, move) => {
      const held = move && !unreadable() ? content() : null;
      const moved = held && move ? move(held) : null;
      doc.transact(() => {
        meta.setAttr(TEMPLATE_ATTR, pin ? { ...pin } : null);
        if (held && moved && !moved.eq(held)) applyChange(held, moved);
      }, origin);
    },
    followPin: (onPin) => followPin(meta, origin, onPin),
  };
}
