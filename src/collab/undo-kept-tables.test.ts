// A writer's undo of a table they inserted after another writer typed in it, in a guarded room
// (DOCE-COLLAB-6.11): the table stays whole as it is, with the columns it was made with, so the
// room admits the undo and the other writer's words stay.

import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import { insertTable } from '../engine/tables.js';
import { undoKeptCount } from './undo-kept.js';

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: text ? [{ type: 'text', text }] : [],
});

// The caret positions at the start of each text block of the first table: its caption, then cells.
function tableBlocks(doc: Node): number[] {
  const starts: number[] = [];
  doc.descendants((node, pos) => {
    if (starts.length > 0) return false;
    if (node.type.name !== 'table_figure') return true;
    node.descendants((inner, offset) => {
      if (inner.isTextblock) starts.push(pos + 1 + offset + 1);
      return !inner.isTextblock;
    });
    return false;
  });
  return starts;
}

const tableOf = (doc: Node) => {
  let table: Node | null = null;
  doc.descendants((node) => {
    if (node.type.name === 'table') table = node;
    return !table;
  });
  return table as Node | null;
};

describe('undo of a table another writer typed in, in a guarded room', () => {
  it.each([
    ['edits', false],
    ['suggests', true],
  ])(
    'DOCE-COLLAB-6.11 keeps the table as it is when the writer who inserted it %s (R25)',
    (_, suggesting) => {
      const { writers, sync, refused, room } = guardedWriters(
        [paragraph('a0000001', 'alpha beta'), paragraph('a0000002', 'omega psi')],
        { lin: { ...EDITOR, suggesting }, grace: SUGGESTER },
      );
      const { lin, grace } = writers;
      lin.select(textAt(lin.state.doc, 'omega psi') + 'omega psi'.length);
      lin.run(insertTable({ rows: 2, columns: 2 }));
      sync();
      const cell = tableBlocks(grace.state.doc)[1];
      if (cell === undefined) throw new Error('No cell.');
      grace.select(cell);
      grace.type('GRACECELL');
      sync();
      const table = tableOf(lin.state.doc);
      expect(lin.undo()).toBe(true);
      // The table stays as the other writer left it, its columns too, and the undo says why.
      expect(tableOf(lin.state.doc)?.eq(expectPresent(table))).toBe(true);
      expect(undoKeptCount(lin.state)).toBe(1);
      sync();
      expect(refused).toEqual([]);
      expect(room()?.textContent).toContain('GRACECELL');
    },
  );

  it('DOCE-COLLAB-6.11 keeps a table inserted in an empty paragraph whose caption and cell others typed in (seed 165)', () => {
    const { writers, sync, refused, room } = guardedWriters(
      [
        paragraph('a0000001', 'alpha beta'),
        paragraph('a0000002', ''),
        paragraph('a0000003', 'omega'),
      ],
      { lin: EDITOR, grace: EDITOR, ada: EDITOR },
    );
    const { lin, grace, ada } = writers;
    lin.select(textAt(lin.state.doc, 'alpha beta') + 'alpha beta'.length + 2);
    lin.run(insertTable({ rows: 2, columns: 2 }));
    sync();
    const [caption, cell] = tableBlocks(grace.state.doc);
    if (caption === undefined || cell === undefined) throw new Error('No table.');
    grace.select(cell);
    grace.type('GRACECELL');
    grace.select(caption);
    grace.type('GRACECAP');
    sync();
    const adaCell = tableBlocks(ada.state.doc)[2];
    if (adaCell === undefined) throw new Error('No cell.');
    ada.select(adaCell);
    ada.type('ADACELL');
    sync();
    const table = tableOf(lin.state.doc);
    expect(lin.undo()).toBe(true);
    expect(tableOf(lin.state.doc)?.eq(expectPresent(table))).toBe(true);
    expect(undoKeptCount(lin.state)).toBe(1);
    sync();
    expect(refused).toEqual([]);
    for (const word of ['GRACECELL', 'GRACECAP', 'ADACELL'])
      expect(room()?.textContent).toContain(word);
  });
});
