import type { Node } from 'prosemirror-model';
import { deleteRow } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { type GuardedWriter, guardedWriters, textAt } from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import {
  insertDocumentSection,
  insertFootnote,
  insertTable,
  joinDocumentSectionBackward,
  moveLayoutSection,
  moveTableLine,
  previewLayoutRepairs,
  setLayoutPreset,
  setTextblockType,
  undoCommand,
} from '../engine/index.js';
import { BASE_TEMPLATE, type StoredNode } from '../model/index.js';
import { fromRelativeJSON, toRelativeJSON } from './relative-positions.js';
import { getRoomSync } from './sync.js';

const wordsOf = (node: Node) => node.textContent;
const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const columns = (preset: string, ...texts: string[]): StoredNode => ({
  type: 'columns',
  attrs: { preset },
  content: texts.map((text) => ({ type: 'column', content: [paragraph(text)] })),
});
const grid = (): StoredNode => ({
  type: 'table',
  content: ['one two', 'red blue', 'low high'].map((words) => ({
    type: 'tableRow',
    content: words.split(' ').map((word) => ({ type: 'tableCell', content: [paragraph(word)] })),
  })),
});
const editor = { edit: true, decide: true, suggest: true, comment: true };
function pair(
  content: StoredNode[] = ['one two three', 'red green blue', 'large small'].map(paragraph),
  reverse = false,
  mounted?: typeof BASE_TEMPLATE,
) {
  const room = guardedWriters(
    content,
    reverse ? { b: editor, a: editor } : { a: editor, b: editor },
    { reference: true, template: mounted },
  );
  if (mounted) room.sync();
  const { a, b } = room.writers;
  const trace = 'seed eeeeeee1, writers ' + (reverse ? 'b→a' : 'a→b');
  expect(a.state.doc.eq(b.state.doc), trace).toBe(true);
  expect(a.state.doc.eq(expectPresent(room.room())), trace).toBe(true);
  function expectAgreement() {
    room.sync();
    const shared = expectPresent(room.room());
    expect(room.refused, trace).toEqual([]);
    expect(room.conflicted).toEqual([]);
    expect(room.disagreements).toEqual([]);
    expect(a.state.doc.eq(shared)).toBe(true);
    expect(b.state.doc.eq(shared)).toBe(true);
    expect(expectPresent(room.lateJoin()).eq(shared), trace).toBe(true);
    return shared;
  }
  return { a, b, expectAgreement, deliver: room.deliver };
}
function place(writer: GuardedWriter, text: string) {
  const pos = textAt(writer.state.doc, text);
  if (pos < 0) throw new Error('Could not select ' + text);
  writer.select(pos);
}
function find(doc: Node, name: string) {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at === -1 && node.type.name === name) at = pos;
    return at === -1;
  });
  if (at < 0) throw new Error('Missing ' + name);
  return at;
}
function outline(doc: Node) {
  return doc.children.map((section) =>
    section
      .child(0)
      .child(1)
      .children.map((block) => block.textContent),
  );
}
function rows(doc: Node) {
  const table = expectPresent(doc.nodeAt(find(doc, 'table')));
  return table.children.map((row) => row.children.map((cell) => cell.textContent).join('|'));
}
// Check both directions. The original character must stay anchored after the peer inserts
// text before it, and a newly created anchor must still address that very same character.
function anchorAt(writer: GuardedWriter, word: string) {
  const sync = expectPresent(getRoomSync(writer.state));
  const anchor = expectPresent(
    toRelativeJSON(sync, writer.state.doc, textAt(writer.state.doc, word) + 1),
  );
  return () => {
    const { doc } = writer.state;
    const pos = textAt(doc, word) + 1;
    expect(fromRelativeJSON(sync, doc, anchor)).toBe(pos);
    expect(toRelativeJSON(sync, doc, pos)).toEqual(anchor);
  };
}
function path(doc: Node, word: string) {
  const pos = doc.resolve(textAt(doc, word));
  return Array.from({ length: pos.depth }, (_, i) =>
    String(pos.node(i + 1).attrs.dataId ?? ''),
  ).filter(Boolean);
}
function extend(writer: GuardedWriter, preset: string, words: string[]) {
  place(writer, 'one');
  writer.run(setLayoutPreset(preset));
  for (const [i, word] of words.entries()) {
    const section = find(writer.state.doc, 'layout_section');
    const layout = expectPresent(writer.state.doc.nodeAt(section));
    const start = layout.children.slice(0, i + 1).reduce((n, col) => n + col.nodeSize, section + 3);
    writer.select(start);
    writer.type(word);
  }
}

function writeBefore(writer: GuardedWriter, word: string) {
  place(writer, word);
  writer.type('NEW ');
  expect(wordsOf(writer.state.doc)).toContain('NEW ' + word);
}

describe('Two editors in a guarded room', () => {
  it.each([false, true])(
    'DOCE-TABLES-1.2 keeps typing in a concurrently moved row, reverse delivery %s',
    (reverse) => {
      const { a, b, expectAgreement } = pair([grid()], reverse);
      const check = anchorAt(b, 'one');
      const ids = path(b.state.doc, 'one');
      a.run(moveTableLine({ table: find(a.state.doc, 'table'), axis: 'row', index: 0 }, 2));
      writeBefore(b, 'one');
      expect(rows(expectAgreement())).toEqual(['red|blue', 'low|high', 'NEW one|two']);
      expect(path(b.state.doc, 'one')).toEqual(ids);
      expect(b.state.selection.head).toBe(textAt(b.state.doc, 'one'));
      check();
    },
  );
  it.each([false, true])(
    'DOCE-COLLAB-4.9 keeps independent moves with the same sequence number, reverse delivery %s',
    (reverse) => {
      const { a, b, expectAgreement } = pair(
        [grid(), columns('single', 'left'), columns('single', 'right')],
        reverse,
      );
      a.run(moveTableLine({ table: find(a.state.doc, 'table'), axis: 'row', index: 0 }, 2));
      place(b, 'right');
      b.run(moveLayoutSection(-1));
      const both = expectAgreement();
      expect(rows(both)).toEqual(['red|blue', 'low|high', 'one|two']);
      expect(outline(both)[0]?.slice(1)).toEqual(['right', 'left']);
      expect(a.undo()).toBe(true);
      const after = expectAgreement();
      expect(rows(after)).toEqual(['one|two', 'red|blue', 'low|high']);
      expect(outline(after)[0]?.slice(1)).toEqual(['right', 'left']);
    },
  );
  it('DOCE-COLLAB-4.9 replays a row move after a delivered but unrendered update', () => {
    const { a, b, expectAgreement, deliver } = pair([grid()]);
    writeBefore(b, 'one');
    deliver();
    expect(rows(a.state.doc)).toEqual(['one|two', 'red|blue', 'low|high']);
    a.run(moveTableLine({ table: find(a.state.doc, 'table'), axis: 'row', index: 0 }, 2));
    expect(rows(expectAgreement())).toEqual(['red|blue', 'low|high', 'NEW one|two']);
    expect(a.undo()).toBe(true);
    expect(rows(expectAgreement())).toEqual(['NEW one|two', 'red|blue', 'low|high']);
  });
  it.each([0, 4])(
    'DOCE-COLLAB-4.9 keeps repeated text offsets after placement, insert at %i',
    (offset) => {
      const { a, b, expectAgreement } = pair([grid()]);
      const from = textAt(a.state.doc, 'one');
      a.dispatch(a.state.tr.insertText('aaaa', from, from + 3));
      expectAgreement();
      a.run(moveTableLine({ table: find(a.state.doc, 'table'), axis: 'row', index: 0 }, 2));
      expectAgreement();
      const sync = expectPresent(getRoomSync(b.state));
      const start = textAt(b.state.doc, 'aaaa');
      const anchor = toRelativeJSON(sync, b.state.doc, start + 2);
      b.select(start + offset);
      b.type('a');
      expect(rows(expectAgreement())).toEqual(['red|blue', 'low|high', 'aaaaa|two']);
      expect(fromRelativeJSON(sync, b.state.doc, anchor)).toBe(start + (offset === 0 ? 3 : 2));
    },
  );
  it('DOCE-COLLAB-4.9 replays typing after a delivered but unrendered move', () => {
    const { a, b, expectAgreement, deliver } = pair([grid()]);
    a.run(moveTableLine({ table: find(a.state.doc, 'table'), axis: 'row', index: 0 }, 2));
    deliver();
    expect(rows(b.state.doc)).toEqual(['one|two', 'red|blue', 'low|high']);
    writeBefore(b, 'one');
    expect(rows(expectAgreement())).toEqual(['red|blue', 'low|high', 'NEW one|two']);
  });
  it('DOCE-TABLES-1.8 control keeps typing in a concurrently moved column', () => {
    const { a, b, expectAgreement } = pair([grid()]);
    a.run(moveTableLine({ table: find(a.state.doc, 'table'), axis: 'column', index: 0 }, 1));
    writeBefore(b, 'one');
    expect(rows(expectAgreement())).toEqual(['two|NEW one', 'blue|red', 'high|low']);
  });
  it('DOCE-COLLAB-6.11 preserves a later edit when undoing a row move', () => {
    const { a, b, expectAgreement } = pair([grid()]);
    a.run(moveTableLine({ table: find(a.state.doc, 'table'), axis: 'row', index: 0 }, 2));
    expect(rows(expectAgreement())).toEqual(['red|blue', 'low|high', 'one|two']);
    writeBefore(b, 'one');
    expect(rows(expectAgreement())).toEqual(['red|blue', 'low|high', 'NEW one|two']);
    expect(a.undo()).toBe(true);
    expect(rows(expectAgreement())).toEqual(['NEW one|two', 'red|blue', 'low|high']);
    expect(a.redo()).toBe(true);
    expect(rows(expectAgreement())).toEqual(['red|blue', 'low|high', 'NEW one|two']);
    expect(a.undo()).toBe(true);
    expect(rows(expectAgreement())).toEqual(['NEW one|two', 'red|blue', 'low|high']);
  });

  it.each([false, true])(
    'DOCE-COLLAB-4.9 keeps typing in a paragraph moved to a new section, reverse delivery %s',
    (reverse) => {
      const { a, b, expectAgreement } = pair(undefined, reverse);
      const check = anchorAt(b, 'green');
      place(a, 'one');
      a.run(insertDocumentSection(BASE_TEMPLATE, null));
      writeBefore(b, 'green');
      expectAgreement();
      expect(b.state.selection.head).toBe(textAt(b.state.doc, 'green'));
      check();
      expect(outline(expectAgreement())).toEqual([
        ['one two three'],
        ['red NEW green blue', 'large small'],
      ]);
    },
  );
  it.each([false, true])(
    'DOCE-COLLAB-4.9 keeps typing through a concurrent section join, reverse delivery %s',
    (reverse) => {
      const { a, b, expectAgreement } = pair(undefined, reverse);
      const check = anchorAt(b, 'green');
      place(a, 'one');
      a.run(insertDocumentSection(BASE_TEMPLATE, null));
      expect(outline(expectAgreement())).toHaveLength(2);
      place(a, 'red');
      a.run(joinDocumentSectionBackward(BASE_TEMPLATE));
      writeBefore(b, 'green');
      expectAgreement();
      expect(b.state.selection.head).toBe(textAt(b.state.doc, 'green'));
      check();
      expect(outline(expectAgreement())).toEqual([
        ['one two three', 'red NEW green blue', 'large small'],
      ]);
    },
  );
  it.each([false, true])(
    'DOCE-COLLAB-4.9 keeps a mark and a footnote on the moved block, reverse delivery %s',
    (reverse) => {
      const { a, b, expectAgreement } = pair(undefined, reverse);
      place(a, 'blue');
      a.run(insertFootnote({ newId: () => 'ff000012' }));
      a.type('footnote body');
      const before = expectAgreement();
      const original = path(before, 'green');
      const marker = anchorAt(b, 'green');
      place(a, 'one');
      a.run(insertDocumentSection(BASE_TEMPLATE, null));
      const from = textAt(b.state.doc, 'green');
      b.dispatch(
        b.state.tr.addMark(from, from + 5, expectPresent(documentSchema.marks.strong).create()),
      );
      const after = expectAgreement();
      expect(path(after, 'green')).toEqual(original);
      const green = after.resolve(textAt(after, 'green')).nodeAfter;
      expect(green?.marks.map((mark) => mark.type.name)).toEqual(['strong']);
      expect(wordsOf(after.child(1))).toContain('footnote body');
      expect(wordsOf(after.child(0))).not.toContain('footnote body');
      marker();
      expect(a.undo()).toBe(true);
      expect(expectAgreement().childCount).toBe(1);
      marker();
    },
  );
  it('DOCE-COLLAB-4.9 preserves typing with template headers and footers mounted', () => {
    const { a, b, expectAgreement } = pair(undefined, false, BASE_TEMPLATE);
    place(a, 'one');
    a.run(insertDocumentSection(BASE_TEMPLATE, null));
    writeBefore(b, 'green');
    expect(outline(expectAgreement())).toEqual([
      ['one two three'],
      ['red NEW green blue', 'large small'],
    ]);
  });
  it.each([false, true])(
    'DOCE-COLLAB-4.9 keeps concurrent typing with a distinct appendix header, reverse %s',
    (reverse) => {
      const template = {
        ...BASE_TEMPLATE,
        sections: [{ name: 'appendix', header: { content: [paragraph('Appendix')] } }],
      };
      const { a, b, expectAgreement } = pair(undefined, reverse, template);
      place(a, 'one');
      a.run(insertDocumentSection(template, 'appendix'));
      writeBefore(b, 'green');
      const moved = expectAgreement();
      expect(outline(moved)).toEqual([['one two three'], ['red NEW green blue', 'large small']]);
      expect(wordsOf(moved.child(1))).toContain('Appendix');
      expect(a.undo()).toBe(true);
      expect(outline(expectAgreement())).toEqual([
        ['one two three', 'red NEW green blue', 'large small'],
      ]);
    },
  );
  it.each([false, true])(
    'DOCE-TABLES-1.2 retains edits during an unrelated paragraph insertion after a move, reverse %s',
    (reverse) => {
      const { a, b, expectAgreement } = pair([grid(), paragraph('outside')], reverse);
      a.run(moveTableLine({ table: find(a.state.doc, 'table'), axis: 'row', index: 0 }, 2));
      expectAgreement();
      const keep = anchorAt(b, 'one');
      place(a, 'outside');
      a.dispatch(a.state.tr.split(a.state.selection.from));
      writeBefore(b, 'one');
      expect(rows(expectAgreement())).toEqual(['red|blue', 'low|high', 'NEW one|two']);
      keep();
      expect(a.undo()).toBe(true);
      expect(rows(expectAgreement())).toEqual(['red|blue', 'low|high', 'NEW one|two']);
      expect(a.undo()).toBe(true);
      expect(rows(expectAgreement())).toEqual(['NEW one|two', 'red|blue', 'low|high']);
    },
  );
  it('DOCE-COLLAB-6.11 preserves a later edit when undoing a section split', () => {
    const { a, b, expectAgreement } = pair();
    place(a, 'one');
    a.run(insertDocumentSection(BASE_TEMPLATE, null));
    expect(outline(expectAgreement())).toHaveLength(2);
    writeBefore(b, 'green');
    expect(outline(expectAgreement())).toEqual([
      ['one two three'],
      ['red NEW green blue', 'large small'],
    ]);
    expect(a.undo()).toBe(true);
    expect(outline(expectAgreement())).toEqual([
      ['one two three', 'red NEW green blue', 'large small'],
    ]);
    expect(a.redo()).toBe(true);
    expect(outline(expectAgreement())).toEqual([
      ['one two three'],
      ['red NEW green blue', 'large small'],
    ]);
    expect(a.undo()).toBe(true);
    expect(outline(expectAgreement())).toEqual([
      ['one two three', 'red NEW green blue', 'large small'],
    ]);
  });
  it.each([false, true])(
    'DOCE-LAYOUT-2.2 retains text in a column that moves to its own section, reverse delivery %s',
    (reverse) => {
      const { a, b, expectAgreement } = pair([columns('halves', 'one', 'two')], reverse);
      const check = anchorAt(b, 'two');
      place(a, 'one');
      a.run(setLayoutPreset('single'));
      writeBefore(b, 'two');
      expect(outline(expectAgreement())).toEqual([['one', 'NEW two']]);
      check();
      expect(a.undo()).toBe(true);
      expect(outline(expectAgreement())).toEqual([['oneNEW two']]);
      check();
    },
  );
  it.each([false, true])(
    'DOCE-LAYOUT-2.3 retains text during a concurrent layout move, reverse delivery %s',
    (reverse) => {
      const { a, b, expectAgreement } = pair(
        [columns('single', 'one'), columns('single', 'two')],
        reverse,
      );
      place(a, 'one');
      a.run(moveLayoutSection(1));
      writeBefore(b, 'one');
      expect(outline(expectAgreement())).toEqual([['two', 'NEW one']]);
    },
  );
  it.each(['halves', 'thirds'])(
    'DOCE-LAYOUT-2.2 keeps the winning preset and column count consistent with concurrent halves and %s',
    (preset) => {
      const { a, b, expectAgreement } = pair([columns('single', 'one')]);
      place(a, 'one');
      place(b, 'one');
      a.run(setLayoutPreset('halves'));
      b.run(setLayoutPreset(preset));
      const layout = expectAgreement().child(0).child(0).child(1).child(0);
      expect(['halves', preset]).toContain(layout.attrs.preset);
      expect(layout.childCount).toBe(layout.attrs.preset === 'halves' ? 2 : 3);
    },
  );
  it.each([false, true])(
    'DOCE-LAYOUT-2.2 keeps every edited extra slot, reverse delivery %s',
    (reverse) => {
      const { a, b, expectAgreement } = pair([columns('single', 'one')], reverse);
      extend(a, 'halves', ['Alice']);
      extend(b, 'thirds', ['Bob', 'Cora']);
      const layouts = expectAgreement().child(0).child(0).child(1).children;
      const words = layouts
        .flatMap((layout) => layout.children.map((col) => col.textContent))
        .filter(Boolean);
      expect(words).toEqual(
        reverse ? ['one', 'Bob', 'Cora', 'Alice'] : ['one', 'Alice', 'Bob', 'Cora'],
      );
      for (const layout of layouts)
        expect(layout.childCount).toBe(layout.attrs.preset === 'halves' ? 2 : 3);
    },
  );
  it('DOCE-LAYOUT-2.2 retains a concurrent edit in a column that looked empty when removed', () => {
    const { a, b, expectAgreement } = pair([columns('single', 'one')]);
    place(a, 'one');
    a.run(setLayoutPreset('halves'));
    expectAgreement();
    b.select(textAt(b.state.doc, 'one') + 7);
    b.type('typed offline');
    a.run(setLayoutPreset('single'));
    expect(outline(expectAgreement())).toEqual([['one', 'typed offline']]);
  });
  it('DOCE-LAYOUT-2.2 previews repairs of known presets without changing unknown layouts or the input', () => {
    const { a } = pair([
      columns('single', 'one', 'two'),
      columns('thirds', 'three'),
      columns('future', 'four', 'five'),
    ]);
    const before = a.state.doc;
    const repaired = previewLayoutRepairs(before);
    expect(outline(repaired)).toEqual([['one', 'two', 'three', 'fourfive']]);
    expect(outline(before)).toEqual([['onetwo', 'three', 'fourfive']]);
    const layouts = repaired.child(0).child(0).child(1).children;
    expect(layouts.map((node) => node.childCount)).toEqual([1, 1, 3, 2]);
    expect(layouts[3]?.attrs.preset).toBe('future');
    expect(previewLayoutRepairs(repaired)).toBe(repaired);
  });
  it('DOCE-COLLAB-6.11 DOCE-COLLAB-6.3 leaves another writer’s later heading level alone', () => {
    const { a, b, expectAgreement } = pair();
    const heading = expectPresent(documentSchema.nodes.heading);
    place(a, 'one');
    a.run(setTextblockType(heading, { level: 1 }));
    expect(expectAgreement().child(0).child(0).child(1).child(0).attrs.level).toBe(1);
    place(b, 'one');
    b.run(setTextblockType(heading, { level: 2 }));
    const before = expectAgreement();
    expect(before.child(0).child(0).child(1).child(0).attrs.level).toBe(2);
    a.undo();
    const after = expectAgreement().child(0).child(0).child(1).child(0);
    expect([after.type.name, after.attrs.level]).toEqual(['heading', 2]);
  });

  it.each(['with view', 'without view', 'after log pruning'])(
    'DOCE-COLLAB-6.11 DOCE-COLLAB-6.3 preserves a table edited by the other writer on undo %s',
    (mode) => {
      const { a, b, expectAgreement } = pair();
      place(a, 'one');
      a.run(insertTable({ rows: 2, columns: 2 }));
      expectAgreement();
      b.select(find(b.state.doc, 'table_cell') + 2);
      b.type('HELLO');
      expect(wordsOf(expectAgreement())).toContain('HELLO');
      if (mode === 'after log pruning') {
        // Synthetic stress input to cross the 10,100-step pruning threshold
        // while leaving the document and undo stack unchanged.
        const tr = a.state.tr;
        const from = textAt(a.state.doc, 'one');
        const strong = expectPresent(documentSchema.marks.strong).create();
        for (let i = 0; i < 5055; i++)
          tr.addMark(from, from + 3, strong).removeMark(from, from + 3, strong);
        expect(tr.doc.eq(a.state.doc)).toBe(true);
        a.raw(tr);
        expectAgreement();
        expect(undoCommand(a.state)).toBe(false);
        place(a, 'one');
        a.type('FRESH ');
        expect(wordsOf(expectAgreement())).toContain('FRESH one');
        expect(a.undo()).toBe(true);
        expect(wordsOf(expectAgreement())).not.toContain('FRESH');
        expect(undoCommand(a.state)).toBe(false);
      }
      if (mode === 'without view') undoCommand(a.state, a.dispatch);
      else a.undo();
      expect(wordsOf(expectAgreement())).toContain('HELLO');
    },
  );
  it('DOCE-COLLAB-4.9 deletes a row of a table whose rows moved', () => {
    const { a, b, expectAgreement } = pair([grid()]);
    a.run(moveTableLine({ table: find(a.state.doc, 'table'), axis: 'row', index: 0 }, 2));
    expectAgreement();
    place(b, 'red');
    b.run(deleteRow);
    expect(rows(expectAgreement())).toEqual(['low|high', 'one|two']);
  });
  it('DOCE-COLLAB-4.9 deletes one moved table while another move stays', () => {
    const { a, expectAgreement } = pair([grid(), paragraph('mid'), grid()]);
    const tables = () => {
      const at: number[] = [];
      a.state.doc.descendants((node, pos) => {
        if (node.type.name === 'table') at.push(pos);
        return true;
      });
      return at;
    };
    for (const table of [0, 1])
      a.run(moveTableLine({ table: expectPresent(tables()[table]), axis: 'row', index: 0 }, 2));
    expectAgreement();
    const figure = find(a.state.doc, 'table_figure');
    const node = expectPresent(a.state.doc.nodeAt(figure));
    a.dispatch(a.state.tr.delete(figure, figure + node.nodeSize));
    const shared = expectAgreement();
    expect(tables()).toHaveLength(1);
    expect(rows(shared)).toEqual(['red|blue', 'low|high', 'one|two']);
  });
});
