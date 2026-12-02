// Readers with the document editing's plugins, bound to one shared room: each acts on its own
// document, and their changes cross only when the room delivers them, so two readers can act at
// the same moment, each before the other's change reaches them.

import * as Y from '@y/y';
import type { Node } from 'prosemirror-model';
import type { Command, Transaction } from 'prosemirror-state';
import { CONTENT_TYPE, writeContent } from '../src/collab/delta.js';
import type { RoomLayout } from '../src/collab/room-layout.js';
import { createDocumentEditing } from '../src/engine/document-editing.js';
import { withElementIds } from '../src/engine/element-ids.js';
import {
  createRelayRoom,
  type HeadlessEditor,
  headlessEditor,
  sharedDocument,
} from './collab-fixtures.js';
import { documentSchema } from './document-markup.js';

/** A room of readers, each named as suggestions name their writers. */
export interface EditingRoom {
  readonly readers: readonly HeadlessEditor[];
  /** The document the room holds. */
  shared(): Node | null;
  /** Delivers every change both ways until none is left, for the readers whose editors are open. */
  settle(): void;
  /** Closes a reader's editor: changes reach its document but nothing more is sent from it. */
  leave(reader: HeadlessEditor): void;
}

/**
 * A room seeded with `start`, its elements given ids, and a reader for each name, on the room's
 * layout or the one given.
 */
export function editingRoom(
  start: Node,
  names: readonly string[],
  layout?: RoomLayout,
): EditingRoom {
  const seed = new Y.Doc();
  writeContent(seed.get(CONTENT_TYPE), withElementIds(start, {}), layout);
  const relay = createRelayRoom(seed);
  const readers = names.map((name, index) => {
    const doc = relay.join(index + 1);
    const plugins = createDocumentEditing(documentSchema, { author: () => name, history: false });
    const shown = sharedDocument(doc, layout) ?? start;
    return headlessEditor(shown, { doc, plugins, manual: true, layout });
  });
  const open = new Set(readers);
  return {
    readers,
    shared: () => sharedDocument(relay.room, layout),
    settle() {
      for (let pass = 0; pass < 6; pass += 1) {
        for (const reader of open) reader.runScheduled();
        relay.deliver(() => Infinity);
      }
      for (const reader of open) reader.runScheduled();
    },
    leave(reader) {
      reader.destroy();
      open.delete(reader);
    },
  };
}

/** Runs a command on a reader's state, failing when it does not apply. */
export function runOn(reader: HeadlessEditor, command: Command): void {
  if (!command(reader.state, (tr: Transaction) => reader.dispatch(tr)))
    throw new Error('The command did not apply.');
}
