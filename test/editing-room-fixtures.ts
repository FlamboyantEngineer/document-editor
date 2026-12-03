// Readers with the document editing's plugins, bound to one shared room: each acts on its own
// document, and their changes cross only when the room delivers them, so two readers can act at
// the same moment, each before the other's change reaches them.

import * as Y from '@y/y';
import type { Node } from 'prosemirror-model';
import type { Command, Transaction } from 'prosemirror-state';
import { CONTENT_TYPE, writeContent } from '../src/collab/delta.js';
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
  /** The room's shared document. */
  readonly doc: Y.Doc;
  /** The document the room holds. */
  shared(): Node | null;
  /** Delivers every change both ways until none is left, for the readers whose editors are open. */
  settle(): void;
  /** Closes a reader's editor: changes reach its document but nothing more is sent from it. */
  leave(reader: HeadlessEditor): void;
}

/** A room seeded with `start`, its elements given ids, and a reader for each name. */
export function editingRoom(start: Node, names: readonly string[]): EditingRoom {
  const seed = new Y.Doc();
  writeContent(seed.get(CONTENT_TYPE), withElementIds(start, {}));
  const relay = createRelayRoom(seed);
  const readers = names.map((name, index) => {
    const doc = relay.join(index + 1);
    const plugins = createDocumentEditing(documentSchema, { author: () => name, history: false });
    const shown = sharedDocument(doc) ?? start;
    return headlessEditor(shown, { doc, plugins, manual: true });
  });
  const open = new Set(readers);
  return {
    readers,
    doc: relay.room,
    shared: () => sharedDocument(relay.room),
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
