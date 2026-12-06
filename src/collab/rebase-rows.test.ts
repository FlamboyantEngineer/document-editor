// A row inserted locally, made again after another writer's change rewrote the table's rows and left
// no row edge where the row mapped (DOCE-COLLAB-4.13).

import { Fragment, type Node, Slice } from 'prosemirror-model';
import { ReplaceStep, Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import table from '../../test/fixtures/documents/table-simple.json' with { type: 'json' };
import { expectDocumentFile } from '../../test/stored-files.js';
import { keptTextStep } from './kept-text.js';
import { rebaseSteps } from './rebase.js';

const START = readFixture(expectDocumentFile(table, 'table'));

// The first table, where its content starts, and its rows.
function firstTable(doc: Node): { start: number; node: Node; rows: Node[] } {
  let found: { start: number; node: Node; rows: Node[] } | null = null;
  doc.descendants((node, pos) => {
    if (found || node.type.name !== 'table') return !found;
    const rows: Node[] = [];
    node.forEach((row) => rows.push(row));
    found = { start: pos + 1, node, rows };
    return false;
  });
  if (!found) throw new Error('No table.');
  return found;
}

// Each row of the first table: its id, and the text of each of its cells.
const rowsOf = (doc: Node) =>
  firstTable(doc).rows.map((row) => {
    const cells: string[] = [];
    row.forEach((cell) => cells.push(cell.textContent));
    return `${String(row.attrs.dataId)}: ${cells.join(' | ')}`;
  });

describe('a row inserted while another writer rewrote the rows', () => {
  it('DOCE-COLLAB-4.13 goes after the row it followed, found by id, splitting no row', () => {
    const { start, node, rows } = firstTable(START);
    const [first, second] = rows;
    if (!first || !second) throw new Error('Too few rows.');
    // Grace moves the first row below the second, in a change that rewrites the rows, their text kept.
    const moved = [second, first, ...rows.slice(2)];
    const end = start + node.content.size;
    const removed = node.content;
    const step = keptTextStep(
      node,
      { from: start, to: end, removed },
      new Slice(Fragment.from(moved), 0, 0),
      true,
    );
    if (!step) throw new Error('No step keeping the text.');
    // Ada, meanwhile, inserts a row between the first two.
    const cell = second.firstChild?.type.createAndFill({ dataId: 'c0000001' });
    const row = cell && second.type.create({ dataId: 'r0000001' }, cell);
    if (!row) throw new Error('No row.');
    const between = start + first.nodeSize;
    const local = [new ReplaceStep(between, between, new Slice(Fragment.from(row), 0, 0))];
    const tr = new Transform(local[0]?.apply(START).doc ?? START);
    const rebased = rebaseSteps(tr, { base: START, local, shared: [step] });
    expect(rebased?.lost).toBe(false);
    const shared = rowsOf(step.apply(START).doc ?? START);
    expect(rowsOf(tr.doc)).toEqual([...shared.slice(0, 2), 'r0000001: ', ...shared.slice(2)]);
  });
});
