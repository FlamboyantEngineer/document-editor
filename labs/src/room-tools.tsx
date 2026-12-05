// The session-in-a-room lab's room controls: two writers deleting both items of a list at once,
// which the editors repair by deleting the list (DOCE-COLLAB-4.10); two changes that each writer may
// make but that do not merge, each moving one paragraph out of a table cell (DOCE-COLLAB-7.4); a block sent with another block's element
// id (DOCE-COLLAB-7.5), the guard's self-check made to fail once (DOCE-COLLAB-7.3), and a block the
// editors' schema cannot read, written by a service on the server (DOCE-COLLAB-4.7).

import { ContentType, type Doc, Type } from '@y/y';
import { create as createDelta } from 'lib0/delta';
import type { Node } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import type { DocumentSession } from '../../src/session/index.js';
import type { SessionRooms } from '../../test/session-rooms.js';
import { ROOM_SERVICE, type RoomGuardControls, type RoomLog } from './room-guard.js';

interface RoomToolsProps {
  rooms: SessionRooms;
  /** Each reader's session, by person id, which the collisions change as the editor would. */
  sessions: ReadonlyMap<string, DocumentSession>;
  documentId: string;
  guard: RoomGuardControls;
  log: RoomLog;
}

type Change = (state: EditorState, writer: 'ada' | 'grace') => Transaction | null;

// Grace goes offline; Ada makes her change, which the room takes; Grace makes hers, which merged
// with Ada's leaves a shape the room refuses, and comes back online.
async function collide(
  { rooms, sessions }: Pick<RoomToolsProps, 'rooms' | 'sessions'>,
  change: Change,
) {
  const grace = rooms.providerOf('grace');
  grace?.disconnect();
  for (const writer of ['ada', 'grace'] as const) {
    sessions.get(writer)?.update((state) => {
      const tr = change(state, writer);
      return tr ? state.apply(tr) : state;
    });
    if (writer === 'ada') await rooms.providerOf('ada')?.whenStored();
  }
  grace?.connect();
}

// Where the first node `found` takes is.
function rangeOf(state: EditorState, found: (node: Node) => boolean): [number, number] | null {
  let range: [number, number] | null = null;
  state.doc.descendants((node, pos) => {
    if (!range && found(node)) range = [pos, pos + node.nodeSize];
    return !range;
  });
  return range;
}

// Ada deletes the list's first item, Grace its second: merged, the list would hold none.
const deleteBothItems: Change = (state, writer) => {
  const words = writer === 'ada' ? 'Log the fault' : 'Raise the alarm';
  const range = rangeOf(
    state,
    (node) => node.type.name === 'list_item' && node.textContent === words,
  );
  return range ? state.tr.delete(...range) : null;
};

// Where a block the table stands in starts and ends: its outermost block in running text.
function tableBlockOf(state: EditorState): [number, number] | null {
  const table = rangeOf(state, (node) => node.type.name === 'table');
  const paragraph = state.schema.nodes['paragraph'];
  if (!table || !paragraph) return null;
  const $pos = state.doc.resolve(table[0]);
  for (let depth = $pos.depth; depth > 0; depth -= 1)
    if ($pos.node(depth).type.contentMatch.matchType(paragraph))
      return [$pos.before(depth + 1), $pos.after(depth + 1)];
  return null;
}

// Each writer moves the cell's first paragraph out of the table, keeping its element id as a cut
// and a paste do: Ada before the table, Grace after it. Merged, the room would hold two blocks with
// one id, which it may not hold.
const emptyCell: Change = (state, writer) => {
  const range = rangeOf(
    state,
    (node) => node.type.name === 'paragraph' && node.textContent === 'Check the panel',
  );
  const block = tableBlockOf(state);
  if (!range || !block) return null;
  const moved = state.doc.slice(...range).content;
  const tr = state.tr.delete(...range);
  return tr.insert(tr.mapping.map(writer === 'ada' ? block[0] : block[1]), moved);
};
const below = (type: Type, index: number) => {
  const child: unknown = type.get(index);
  if (!(child instanceof Type))
    throw new TypeError(`The room holds no element at ${String(index)}`);
  return child;
};

// The room's body: the document, its first section, then the section's body.
function bodyOf(doc: Doc): Type {
  return below(below(below(doc.get('content'), 0), 0), 1);
}

// Ada's client sends a copy of the scope's first sentence, its element id and all, as a writer's
// own change: the room would hold two blocks with one id (DOCE-COLLAB-7.5). The body holds its
// blocks as one flow, each textblock a marker followed by its text, so the copy is the sentence's
// marker and text put in again before it.
function sendCopiedId(rooms: SessionRooms) {
  const doc = rooms.providerOf('ada')?.doc;
  if (!doc) return;
  const body = bodyOf(doc);
  let index = 0;
  for (let item = body._start; item; item = item.right) {
    const content: unknown = item.content;
    const marker = content instanceof ContentType ? content.type : null;
    if (!item.deleted && marker?.getAttr('dataId') === 'a0000002') {
      const copy = (marker as Type & { clone(): Type }).clone();
      const sentence = 'The system shall report each fault within one second.';
      body.applyDelta(createDelta().retain(index).insert([copy]).insert(sentence).done());
      return;
    }
    if (!item.deleted && item.countable) index += item.length;
  }
}

// A block of a type a newer schema added, written into the room's content after its first block.
function writeUnknownBlock(doc: Doc) {
  const blocks = bodyOf(doc);
  const added = createDelta('hologram').insert('Seen from every side.').done();
  blocks.applyDelta(createDelta().retain(1).insert([added]).done());
}

/** The room's controls, above the readers. */
export function RoomTools({ rooms, sessions, documentId, guard, log }: RoomToolsProps) {
  const serviceWrite = async () => {
    const handle = await rooms.server.openRoom(documentId);
    try {
      handle.transact({ actor: { id: ROOM_SERVICE }, capabilities: [] }, writeUnknownBlock);
      log.add(`${ROOM_SERVICE}: wrote a block the editors cannot read.`);
    } finally {
      handle.release();
    }
  };
  return (
    <fieldset>
      <legend>Room</legend>
      <button type="button" onClick={() => void collide({ rooms, sessions }, deleteBothItems)}>
        Delete both list items at once
      </button>{' '}
      <button type="button" onClick={() => void collide({ rooms, sessions }, emptyCell)}>
        Move a table cell’s paragraph out from both sides
      </button>{' '}
      <button type="button" onClick={() => sendCopiedId(rooms)}>
        Ada sends a block with another block’s id
      </button>{' '}
      <button
        type="button"
        onClick={() => {
          guard.breakNextSelfCheck();
          log.add('The guard’s next self-check will fail.');
        }}
      >
        Break the guard’s next self-check
      </button>{' '}
      <button type="button" onClick={() => void serviceWrite()}>
        Write a block the editors cannot read
      </button>
    </fieldset>
  );
}
