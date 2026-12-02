// Editors bound to shared Yjs documents, without a DOM: each runs its plugin views on a view of its
// state, as the paged layout's canonical state does, and peers reach each other through a shared
// room that relays updates in its own order, as a room server does.

import * as Y from '@y/y';
import type { Node } from 'prosemirror-model';
import { EditorState, type Plugin, type PluginView, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { CONTENT_TYPE, readContent } from '../src/collab/delta.js';
import { type CollabSyncOptions, createCollabSync } from '../src/collab/index.js';
import type { RoomLayout } from '../src/collab/room-layout.js';
import { getCollabSync } from '../src/collab/sync.js';
import { type DocumentFile, readDocumentFile } from '../src/model/index.js';
import { documentSchema } from './document-markup.js';

/** An editor without a DOM: its state, what it dispatched, and its plugin views. */
export interface HeadlessEditor {
  readonly view: EditorView;
  readonly doc: Y.Doc;
  /** Every transaction dispatched, in order. */
  readonly dispatched: Transaction[];
  readonly state: EditorState;
  dispatch(tr: Transaction): void;
  /** Runs the plugin views' updates held back while `lagging`. */
  catchUp(): void;
  /** Whether plugin views are updated only on `catchUp`, as when a view renders late. */
  lagging: boolean;
  /** The changes the scheduler holds, run on `runScheduled` when the editor schedules by hand. */
  readonly scheduled: (() => void)[];
  runScheduled(): void;
  destroy(): void;
}

export interface HeadlessOptions extends Partial<CollabSyncOptions> {
  doc?: Y.Doc;
  /** Plugins before the sync plugin. */
  plugins?: readonly Plugin[];
  /** Holds scheduled work until `runScheduled`. */
  manual?: boolean;
}

/** A document's state with a shared document's sync plugin, run without a DOM. */
export function headlessEditor(start: Node, options: HeadlessOptions = {}): HeadlessEditor {
  const doc = options.doc ?? new Y.Doc();
  const scheduled: (() => void)[] = [];
  const schedule = options.manual ? (run: () => void) => scheduled.push(run) : options.schedule;
  const sync = createCollabSync({
    doc,
    scope: options.scope,
    isRemoteOrigin: options.isRemoteOrigin,
    schedule,
    onUnreadable: options.onUnreadable,
    unconfirmedUpdates: options.unconfirmedUpdates,
    mayEdit: options.mayEdit,
    layout: options.layout,
  });
  let state = EditorState.create({ doc: start, plugins: [...(options.plugins ?? []), sync] });
  const dispatched: Transaction[] = [];
  let views: PluginView[] = [];
  let behind: EditorState | null = null;
  const update = (previous: EditorState) => {
    for (const each of views) each.update?.(view, previous);
  };
  const editor: HeadlessEditor = {
    get view() {
      return view;
    },
    doc,
    dispatched,
    get state() {
      return state;
    },
    dispatch(tr) {
      dispatched.push(tr);
      const previous = state;
      state = state.apply(tr);
      if (editor.lagging) behind ??= previous;
      else update(previous);
    },
    catchUp() {
      if (behind) update(behind);
      behind = null;
    },
    lagging: false,
    scheduled,
    runScheduled() {
      while (scheduled.length > 0) scheduled.shift()?.();
    },
    destroy() {
      for (const each of views) each.destroy?.();
      views = [];
    },
  };
  const view = {
    // Plugin views that paint, such as code highlighting, read the view's document.
    dom: typeof document === 'undefined' ? undefined : document.createElement('div'),
    get state() {
      return state;
    },
    dispatch: (tr: Transaction) => editor.dispatch(tr),
  } as unknown as EditorView;
  views = state.plugins.flatMap((plugin) => (plugin.spec.view ? [plugin.spec.view(view)] : []));
  return editor;
}

/** A stored document read with the default schema. */
export function readFixture(file: DocumentFile): Node {
  return readDocumentFile(file, documentSchema).doc;
}

/** The document a shared document holds. */
export function sharedDocument(doc: Y.Doc, layout?: RoomLayout): Node | null {
  return readContent(documentSchema, doc.get(CONTENT_TYPE), layout);
}

/** The undo manager of an editor's own changes, as the conversion thread's undo commands make. */
export function undoManagerOf(editor: HeadlessEditor): Y.UndoManager {
  const sync = getCollabSync(editor.state);
  if (!sync) throw new Error('The editor runs no sync plugin.');
  return new Y.UndoManager(sync.type, {
    trackedOrigins: new Set([sync.origin]),
    captureTimeout: 0,
  });
}

// The updates a peer made that the room has not echoed back yet, as the room provider tracks them
// (collaboration-tools `getUnconfirmedUpdates()`): each update's content until an update from the
// room holds it.
function trackUnconfirmed(doc: Y.Doc) {
  let pending: Y.ContentIds[] = [];
  return {
    record(update: Uint8Array) {
      pending.push(Y.createContentIdsFromUpdate(update));
    },
    confirm(update: Uint8Array) {
      const received = Y.createContentIdsFromUpdate(update);
      pending = pending
        .map((ids) => Y.excludeContentIds(ids, received))
        .filter((ids) => !(ids.inserts.isEmpty() && ids.deletes.isEmpty()));
    },
    updates(): Uint8Array[] {
      if (pending.length === 0) return [];
      const state = Y.encodeStateAsUpdate(doc);
      return pending.map((ids) => Y.intersectUpdateWithContentIds(state, ids));
    },
  };
}

interface RelayPeer {
  readonly doc: Y.Doc;
  readonly toRoom: Uint8Array[];
  readonly fromRoom: Uint8Array[];
  readonly unconfirmed: ReturnType<typeof trackUnconfirmed>;
}

/**
 * A shared room in one process: each peer's updates reach the room in the order they were made,
 * and the room's reach each peer in the room's order, both when `deliver` lets them through. With
 * `echo`, the room sends each update to its sender too, as a room server does, and each peer
 * knows which of its updates the room has not echoed yet (`unconfirmed`).
 */
export function createRelayRoom(seed: Y.Doc, { echo = false }: { echo?: boolean } = {}) {
  const room = new Y.Doc();
  Y.applyUpdate(room, Y.encodeStateAsUpdate(seed));
  const peers: RelayPeer[] = [];
  room.on('update', (update: Uint8Array, origin: unknown) => {
    for (const peer of peers) if (echo || peer !== origin) peer.fromRoom.push(update);
  });
  const take = (queue: Uint8Array[], count: number, apply: (update: Uint8Array) => void) => {
    for (let n = 0; n < count && queue.length > 0; n += 1) apply(queue.shift() as Uint8Array);
  };
  const peerOf = (doc: Y.Doc) => peers.find((peer) => peer.doc === doc) as RelayPeer;
  const send = (peer: RelayPeer, count = Infinity) =>
    take(peer.toRoom, count, (update) => Y.applyUpdate(room, update, peer));
  const receive = (peer: RelayPeer, count = Infinity) =>
    take(peer.fromRoom, count, (update) => {
      peer.unconfirmed.confirm(update);
      Y.applyUpdate(peer.doc, update, 'network');
    });
  return {
    room,
    /** A peer's document, synced with the room. */
    join(clientID: number): Y.Doc {
      const doc = new Y.Doc();
      doc.clientID = clientID;
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(room), 'network');
      const peer: RelayPeer = { doc, toRoom: [], fromRoom: [], unconfirmed: trackUnconfirmed(doc) };
      doc.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin === 'network') return;
        peer.toRoom.push(update);
        if (echo) peer.unconfirmed.record(update);
      });
      peers.push(peer);
      return doc;
    },
    /** The updates of a peer's the room has not echoed yet, oldest first. */
    unconfirmed: (doc: Y.Doc) => () => peerOf(doc).unconfirmed.updates(),
    /** Lets a peer's updates reach the room. */
    send: (doc: Y.Doc) => send(peerOf(doc)),
    /** Lets a peer's updates reach the room as one, as a provider sends them on reconnecting. */
    sendMerged(doc: Y.Doc): void {
      const peer = peerOf(doc);
      if (peer.toRoom.length === 0) return;
      const merged = Y.mergeUpdates(peer.toRoom.splice(0) as Uint8Array<ArrayBuffer>[]);
      Y.applyUpdate(room, merged, peer);
    },
    /** Lets the room's updates reach a peer. */
    receive: (doc: Y.Doc) => receive(peerOf(doc)),
    /** Lets up to `count()` updates through each way for each peer. */
    deliver(count: () => number): void {
      for (const peer of peers) send(peer, count());
      for (const peer of peers) receive(peer, count());
    },
  };
}

/** A seeded pseudo-random number generator (mulberry32), so a failing seed replays. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
