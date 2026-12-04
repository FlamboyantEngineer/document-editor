// A writer's undo of a column change in a room that reads tables by column (DOCE-TABLES-1.8,
// DOCE-COLLAB-6.11): after another writer typed in that column, every writer ends with the same
// table, every row as wide as the others, and the other writer's word kept. A column insert taken
// back after another writer typed in it leaves the table whole, as a table they typed in. A row or
// column change undone after another writer added a column or a row takes back the writer's own
// change alone: the other writer's column or row stays, and a row put back reads an empty cell in a
// column added since.

import * as Y from '@y/y';
import type { Node } from 'prosemirror-model';
import { type Command, TextSelection, type Transaction } from 'prosemirror-state';
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import {
  createRelayRoom,
  headlessEditor,
  readFixture,
  sharedDocument,
} from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { createDocumentEditing } from '../engine/document-editing.js';
import { withElementIds } from '../engine/element-ids.js';
import { undoCommand } from '../engine/undo-commands.js';
import type { StoredNode } from '../model/index.js';
import { CONTENT_TYPE, writeContent } from './delta.js';
import { createCollabUndo } from './undo.js';
import { undoKeptCount } from './undo-kept.js';

const cell = (value: string): StoredNode => ({
  type: 'tableCell',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
});
const row = (...values: string[]): StoredNode => ({ type: 'tableRow', content: values.map(cell) });

// The table's rows, each as its cells' text.
function rowsOf(doc: Node): string[] {
  const rows: string[] = [];
  doc.descendants((node) => {
    if (node.type.name !== 'table_row') return true;
    rows.push(node.children.map((each) => each.textContent).join('|'));
    return false;
  });
  return rows;
}

function textAt(doc: Node, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  return found;
}

function writer(start: Node, doc: Y.Doc, name: string) {
  const editing = createDocumentEditing(documentSchema, { history: false, author: () => name });
  const editor = headlessEditor(start, {
    doc,
    isRemoteOrigin: (origin) => origin === 'network',
    plugins: [...editing, createCollabUndo()],
  });
  const dispatch = (tr: Transaction) => editor.dispatch(tr);
  return Object.assign(editor, {
    caret(value: string) {
      const at = textAt(editor.state.doc, value);
      dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
    },
    write(value: string, at: number) {
      dispatch(editor.state.tr.insertText(value, at));
    },
    run: (command: Command) => command(editor.state, dispatch, editor.view),
    undo: () => undoCommand(editor.state, dispatch, editor.view),
  });
}

const settle = () =>
  new Promise<void>((resolve) => {
    queueMicrotask(resolve);
  });

async function room() {
  const start = withElementIds(
    readFixture({
      formatVersion: 1,
      sections: [
        { name: null, content: [{ type: 'table', content: [row('H1', 'H2'), row('a1', 'a2')] }] },
      ],
    }),
  );
  const seed = new Y.Doc();
  writeContent(seed.get(CONTENT_TYPE), start);
  const relay = createRelayRoom(seed);
  const ada = writer(start, relay.join(1), 'ada');
  const grace = writer(start, relay.join(2), 'grace');
  const sync = async () => {
    for (let round = 0; round < 4; round += 1) {
      relay.deliver(() => Number.POSITIVE_INFINITY);
      await settle();
    }
    const shared = sharedDocument(relay.room);
    expect(shared && ada.state.doc.eq(shared) && grace.state.doc.eq(shared)).toBe(true);
  };
  await sync();
  return { ada, grace, sync };
}

describe('undo of a column change another writer typed in', () => {
  it('DOCE-TABLES-1.8 DOCE-COLLAB-6.11 keeps the other writer’s word when a column insert is undone', async () => {
    const { ada, grace, sync } = await room();
    ada.caret('a1');
    expect(addColumnAfter(ada.state, (tr) => ada.dispatch(tr))).toBe(true);
    await sync();
    expect(rowsOf(grace.state.doc)).toEqual(['H1||H2', 'a1||a2']);
    grace.write('GRACE', textAt(grace.state.doc, 'a2') - 4);
    await sync();
    expect(rowsOf(ada.state.doc)).toEqual(['H1||H2', 'a1|GRACE|a2']);
    expect(undoKeptCount(ada.state)).toBe(0);
    expect(ada.undo()).toBe(true);
    await sync();
    expect(rowsOf(grace.state.doc)).toEqual(['H1||H2', 'a1|GRACE|a2']);
    expect(undoKeptCount(ada.state)).toBe(1);
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-6.11 brings a deleted column back with the other writer’s word', async () => {
    const { ada, grace, sync } = await room();
    grace.write('GRACE', textAt(grace.state.doc, 'a2'));
    await sync();
    ada.caret('H2');
    expect(deleteColumn(ada.state, (tr) => ada.dispatch(tr))).toBe(true);
    await sync();
    expect(rowsOf(grace.state.doc)).toEqual(['H1', 'a1']);
    expect(ada.undo()).toBe(true);
    await sync();
    expect(rowsOf(grace.state.doc)).toEqual(['H1|H2', 'a1|GRACEa2']);
  });
});

describe('undo of a row or column change after another writer changed the table', () => {
  // Ada's change, then Grace's, then Ada's undo: the rows every writer then reads.
  async function undoneAfter(
    adas: [string, Command],
    graces: [string, Command],
  ): Promise<string[]> {
    const { ada, grace, sync } = await room();
    ada.caret(adas[0]);
    expect(ada.run(adas[1])).toBe(true);
    await sync();
    grace.caret(graces[0]);
    expect(grace.run(graces[1])).toBe(true);
    await sync();
    expect(ada.undo()).toBe(true);
    await sync();
    return rowsOf(grace.state.doc);
  }

  it('DOCE-TABLES-1.8 DOCE-COLLAB-6.11 takes a row out and keeps a column added since', async () => {
    const rows = await undoneAfter(['a1', addRowAfter], ['H1', addColumnAfter]);
    expect(rows).toEqual(['H1||H2', 'a1||a2']);
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-6.11 takes a column out and keeps a row added since', async () => {
    const rows = await undoneAfter(['a1', addColumnAfter], ['a2', addRowAfter]);
    expect(rows).toEqual(['H1|H2', 'a1|a2', '|']);
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-6.11 brings a row back with an empty cell in a column added since', async () => {
    const rows = await undoneAfter(['a1', deleteRow], ['H1', addColumnAfter]);
    expect(rows).toEqual(['H1||H2', 'a1||a2']);
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-6.11 brings a column back with an empty cell in a row added since', async () => {
    const rows = await undoneAfter(['H2', deleteColumn], ['a1', addRowAfter]);
    expect(rows).toEqual(['H1|H2', 'a1|a2', '|']);
  });
});
