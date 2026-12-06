// A change sent on the flowing layout (DOCE-COLLAB-6.10): a split, a join, a change of type and a
// change of nesting insert, delete or change markers, and never delete text.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyUpdate,
  ContentString,
  Doc,
  encodeStateAsUpdate,
  Item,
  iterateStructsByIdSet,
  type Transaction as YTransaction,
} from '@y/y';
import { joinBackward, setBlockType, splitBlock } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import { liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list';
import { EditorState, type Transaction } from 'prosemirror-state';
import { Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import { afterCommand, FLOW_START as START, positionOf } from '../../test/flow-edits.js';
import { expectPresent } from '../../test/narrowing.js';
import { parseDocumentFile } from '../../test/stored-files.js';
import type { StoredNode } from '../model/index.js';
import { readContent, writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { createGuardPositions } from './guard-positions.js';
import { changedRanges } from './step-ranges.js';

const fixtures = join(import.meta.dirname, '../../test/fixtures/documents');
const files = readdirSync(fixtures)
  .filter((file) => file.endsWith('.json'))
  .sort();
const documents = files.map((file) =>
  readFixture(parseDocumentFile(readFileSync(join(fixtures, file), 'utf8'), file)),
);
// Each fixture sent over the one before it, one case each, so a case stays short on a loaded runner.
const consecutive = files.slice(1).map((file, index) => ({ from: files[index], to: file, index }));

// Sends `b` to a room holding `a`, as the binding sends a change, and expects the room to read as `b`.
// Answers how many characters of text the change deleted.
function expectSent(a: Node, b: Node): number {
  const doc = new Doc();
  const type = doc.get('content');
  writeContent(type, a);
  let deleted = 0;
  doc.on('afterTransaction', (transaction: YTransaction) => {
    iterateStructsByIdSet(transaction, transaction.deleteSet, (struct) => {
      if (struct instanceof Item && struct.content instanceof ContentString)
        deleted += struct.length;
    });
  });
  doc.transact(() => type.applyDelta(diffNodes(a, b)));
  expect(readContent(schema, type)?.toJSON()).toEqual(b.toJSON());
  return deleted;
}

// A transaction with the footnotes the deletion took out deleted as well, as the editor does.
const withoutNotes = (tr: Transaction) => {
  tr.doc.descendants((node, pos) => {
    if (node.type.name === 'footnote_entry') tr.delete(pos, pos + node.nodeSize);
    return !node.isTextblock;
  });
  return tr;
};

// Text of one writer's suggestion is deleted up to a character equal to one of another writer's
// suggestion that the editor keeps: the room keeps that character, not the deleted one beside
// it, so no change lays a suggestion on text the room held outside it (DOCE-COLLAB-7.2).
const suggest = (kind: 'insertion' | 'deletion', author: string, id: string) =>
  expectPresent(schema.marks[kind]).create({ dataId: id, dataAuthor: author });

const pages = (...content: StoredNode[]) =>
  readFixture({ formatVersion: 1, sections: [{ name: null, content }] });

const words = (text: string) => ({ type: 'text', text });
const paragraph = (id: string, ...content: StoredNode[]) => ({
  type: 'paragraph',
  attrs: { id },
  content,
});

describe('changes sent on the flowing layout', () => {
  it.each([
    ['a split', splitBlock, 'two'],
    ['a split at a block’s start', splitBlock, 'four'],
    ['a join', joinBackward, 'four'],
    [
      'a change of type',
      setBlockType(expectPresent(schema.nodes['heading']), { level: 2 }),
      'four',
    ],
    ['a list wrapped', wrapInList(expectPresent(schema.nodes['bullet_list'])), 'four'],
    ['a list item lifted', liftListItem(expectPresent(schema.nodes['list_item'])), 'eight'],
    ['a list item sunk', sinkListItem(expectPresent(schema.nodes['list_item'])), 'eight'],
  ] as const)('DOCE-COLLAB-6.10 sends %s without deleting text', (_name, command, text) => {
    expect(expectSent(START, afterCommand(command, text))).toBe(0);
  });

  it('DOCE-COLLAB-6.10 sends a change of an embedded block’s own attributes', () => {
    // A figure suggested for deletion whole, and a rule's attributes, change on their own types.
    const embedded = new Set(['figure', 'horizontal_rule', 'embed', 'script_block']);
    const changed = documents.filter((doc) => {
      let found = false;
      doc.descendants((node) => {
        found ||= embedded.has(node.type.name);
        return !found;
      });
      return found;
    });
    expect(changed.length).toBeGreaterThan(0);
    for (const doc of changed) {
      const tr = new Transform(doc);
      doc.descendants((node, pos) => {
        if (node.type.name === 'figure') {
          tr.setNodeAttribute(pos, 'suggestionSplitKind', 'deletion');
          tr.setNodeAttribute(pos, 'suggestionSplitId', 's0000001');
          tr.setNodeAttribute(pos, 'dataAuthor', 'lin');
        } else if (embedded.has(node.type.name)) tr.setNodeAttribute(pos, 'dataAuthor', 'lin');
        return !embedded.has(node.type.name);
      });
      expect(expectSent(doc, tr.doc)).toBe(0);
      expect(expectSent(tr.doc, doc)).toBe(0);
    }
  });

  it('DOCE-COLLAB-6.10 DOCE-SUGGESTIONS-1.4 keeps a table suggested for deletion, and its text, as the table it was', () => {
    // A table's holder has no element id: it is matched by its type and the attributes a
    // suggestion leaves alone, so its cells' and caption's text is never deleted and typed anew.
    const tables = documents.filter((doc) => {
      let found = false;
      doc.descendants((node) => {
        found ||= node.type.name === 'table_figure';
        return !found;
      });
      return found;
    });
    expect(tables.length).toBeGreaterThan(0);
    for (const doc of tables) {
      const tr = new Transform(doc);
      doc.descendants((node, pos) => {
        if (node.type.name !== 'table_figure') return true;
        tr.setNodeAttribute(pos, 'suggestionSplitKind', 'deletion');
        tr.setNodeAttribute(pos, 'suggestionSplitId', 's0000001');
        return false;
      });
      expect(expectSent(doc, tr.doc)).toBe(0);
      expect(expectSent(tr.doc, doc)).toBe(0);
    }
  });

  it('DOCE-COLLAB-6.10 sends typing and formatting inside a block as they are', () => {
    const from = positionOf(START, 'two');
    const tr = EditorState.create({ doc: START }).tr.insertText('TWO', from, from + 3);
    tr.addMark(
      positionOf(tr.doc, 'four'),
      positionOf(tr.doc, 'four') + 4,
      expectPresent(schema.marks['strong']).create(),
    );
    expect(expectSent(START, tr.doc)).toBe(3);
  });

  const note = {
    type: 'footnote',
    attrs: { id: 'fn-0001', elementId: 'e0000001' },
    content: [words('A note.')],
  };
  it.each([
    [
      'in one flow',
      pages(paragraph('a1', words('one two')), paragraph('a2', words('four five six'))),
    ],
    [
      'with a footnote the change deletes',
      pages(
        paragraph('a1', words('one two')),
        paragraph('a2', words('mid'), note, words(' end')),
        paragraph('a3', words('four five six')),
      ),
    ],
  ])(
    'DOCE-COLLAB-6.10 DOCE-COLLAB-7.2 keeps the suggested character the editor keeps, %s',
    (_name, start) => {
      const space = positionOf(start, 'one') + 3;
      const five = positionOf(start, 'five');
      const a = EditorState.create({ doc: start })
        .tr.addMark(space, space + 1, suggest('insertion', 'grace', 'd0000001'))
        .addMark(five, five + 5, suggest('insertion', 'lin', 'd0000002')).doc;
      const b = withoutNotes(EditorState.create({ doc: a }).tr.delete(space, five + 4)).doc;
      const doc = new Doc();
      const type = doc.get('content');
      writeContent(type, a);
      const kept = createGuardPositions(type, a).idAt(five + 4);
      type.applyDelta(diffNodes(a, b));
      expect(readContent(schema, type)?.toJSON()).toEqual(b.toJSON());
      expect(createGuardPositions(type, b).idAt(space)).toEqual(kept);
    },
  );

  it('DOCE-COLLAB-6.10 DOCE-COLLAB-7.2 keeps a character under another suggestion the editor keeps', () => {
    const start = pages(
      paragraph('a1', words('Figures')),
      paragraph('a2', words('plan north beds')),
    );
    const end = positionOf(start, 'Figures') + 7;
    let tr = EditorState.create({ doc: start }).tr.insertText('XY ', end);
    tr = tr.addMark(end, end + 3, suggest('insertion', 'lin', 'd0000001'));
    const north = positionOf(tr.doc, ' north');
    tr = tr.addMark(north, north + 11, suggest('deletion', 'lin', 'd0000002'));
    const a = tr.doc;
    const b = EditorState.create({ doc: a }).tr.delete(end + 2, north + 6).doc;
    const doc = new Doc();
    const type = doc.get('content');
    writeContent(type, a);
    const kept = createGuardPositions(type, a).idAt(north + 6);
    type.applyDelta(diffNodes(a, b));
    expect(readContent(schema, type)?.toJSON()).toEqual(b.toJSON());
    expect(createGuardPositions(type, b).idAt(end + 2)).toEqual(kept);
  });

  it('DOCE-COLLAB-6.10 DOCE-COLLAB-7.2 never keeps a character under one suggestion as another’s', () => {
    const start = pages(paragraph('a1', words('one ')), paragraph('a2', words('two')));
    const space = positionOf(start, 'one') + 3;
    const a = EditorState.create({ doc: start }).tr.addMark(
      space,
      space + 1,
      suggest('insertion', 'grace', 'd0000001'),
    ).doc;
    const joined = EditorState.create({ doc: a }).tr.join(space + 2);
    const b = joined
      .removeMark(space, space + 1)
      .addMark(space, space + 1, suggest('deletion', 'lin', 'd0000002')).doc;
    const doc = new Doc();
    const type = doc.get('content');
    writeContent(type, a);
    const grace = createGuardPositions(type, a).idAt(space);
    type.applyDelta(diffNodes(a, b));
    expect(readContent(schema, type)?.toJSON()).toEqual(b.toJSON());
    expect(createGuardPositions(type, b).idAt(space)).not.toEqual(grace);
  });

  it('DOCE-COLLAB-6.10 DOCE-COLLAB-7.2 keeps the suggested character the editor keeps in one block, whatever steps made it', () => {
    const start = pages(paragraph('a1', words('one two three four')));
    const two = positionOf(start, 'two');
    const four = positionOf(start, 'four');
    const a = EditorState.create({ doc: start })
      .tr.addMark(two - 1, two, suggest('insertion', 'grace', 'd0000001'))
      .addMark(four - 1, four, suggest('insertion', 'lin', 'd0000002')).doc;
    const b = EditorState.create({ doc: a }).tr.delete(two - 1, four - 1).doc;
    const doc = new Doc();
    const type = doc.get('content');
    writeContent(type, a);
    const kept = createGuardPositions(type, a).idAt(four - 1);
    type.applyDelta(diffNodes(a, b));
    expect(readContent(schema, type)?.toJSON()).toEqual(b.toJSON());
    expect(createGuardPositions(type, b).idAt(two - 1)).toEqual(kept);
  });

  it.each(consecutive)('DOCE-COLLAB-6.10 sends $to over $from', ({ index }) => {
    expectSent(expectPresent(documents[index]), expectPresent(documents[index + 1]));
  });
});

describe('a long deletion that joins blocks', () => {
  it('DOCE-COLLAB-6.10 DOCE-COLLAB-4.8 deletes only the text it deleted, past thousands of characters', () => {
    const middle = Array.from({ length: 30 }, (_, index) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: `Paragraph ${index} `.padEnd(100, 'x') }],
    }));
    const a = readFixture({
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Quotes' }] },
            ...middle,
            { type: 'paragraph', content: [{ type: 'text', text: 'barrel at each corner' }] },
          ],
        },
      ],
    });
    const [from, to] = [positionOf(a, 'Quotes') + 'Quotes'.length, positionOf(a, 'barrel')];
    const b = new Transform(a).delete(from, to).doc;
    expect(b.textBetween(0, b.content.size)).toContain('Quotesbarrel at each corner');
    expect(expectSent(a, b)).toBe(30 * 100);
  });
});

describe('a word typed in the change that joins blocks', () => {
  it('DOCE-COLLAB-6.10 keeps no letter of the text the steps deleted as a letter they typed', () => {
    const a = readFixture({
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'p0000001' },
              content: [{ type: 'text', text: 'ab lx' }],
            },
            {
              type: 'paragraph',
              attrs: { id: 'p0000002' },
              content: [{ type: 'text', text: 'cd' }],
            },
          ],
        },
      ],
    });
    // The writer deletes "lx" and the break after it, then types "ly" there.
    const at = positionOf(a, 'lx');
    const tr = new Transform(a).delete(at, positionOf(a, 'cd'));
    tr.insert(at, schema.text('ly'));
    const ranges = changedRanges(tr.steps);
    const [ada, lin] = [new Doc(), new Doc()];
    writeContent(ada.get('content'), a);
    applyUpdate(lin, encodeStateAsUpdate(ada));
    const change = diffNodes(a, tr.doc, { places: { ranges, a: -1, b: -1 } });
    ada.get('content').applyDelta(change);
    expect(readContent(schema, ada.get('content'))?.eq(tr.doc)).toBe(true);
    // Another writer types right after the old "l" at the same moment.
    const other = expectPresent(readContent(schema, lin.get('content')));
    const typed = new Transform(other).insert(positionOf(other, 'lx') + 1, schema.text('Z')).doc;
    lin.get('content').applyDelta(diffNodes(other, typed));
    applyUpdate(ada, encodeStateAsUpdate(lin));
    expect(readContent(schema, ada.get('content'))?.textContent).toContain('ly');
  });
});

const table = (id: string, text: string) => ({
  type: 'table',
  attrs: { id: `${id}1` },
  content: [
    { type: 'caption', content: [{ type: 'text', text: `Table ${id}` }] },
    {
      type: 'tableRow',
      attrs: { id: `${id}2` },
      content: [
        {
          type: 'tableCell',
          attrs: { id: `${id}3` },
          content: [
            { type: 'paragraph', attrs: { id: `${id}4` }, content: [{ type: 'text', text }] },
          ],
        },
      ],
    },
  ],
});
const file = (tables: StoredNode[], before: StoredNode[] = []) =>
  readFixture({
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          ...before,
          {
            type: 'paragraph',
            attrs: { id: 'p0000001' },
            content: [{ type: 'text', text: 'Intro' }],
          },
          ...tables,
        ],
      },
    ],
  });

// A paragraph of the given inline content, under one id.
const loneParagraph = (...content: StoredNode[]) => ({
  type: 'paragraph',
  attrs: { id: 'a1' },
  content,
});

describe('an embedded block with no id of its own', () => {
  it('DOCE-COLLAB-6.10 keeps each table in its own shared type when one is inserted before it', () => {
    const a = file([table('b000000', 'cell text')]);
    const b = file([table('c000000', 'new'), table('b000000', 'cell text more')]);
    expect(expectSent(a, b)).toBe(0);
  });

  it('DOCE-COLLAB-6.10 changes a table’s caption in place when it gains an element id as its cell changes', () => {
    const a = file([table('b000000', 'cell text')]);
    let at = -1;
    a.descendants((node, pos) => {
      if (node.type.name === 'table_caption') at = pos;
      return at < 0;
    });
    const b = new Transform(a)
      .setNodeAttribute(at, 'dataId', 'd0000001')
      .insert(positionOf(a, 'cell text') + 'cell text'.length, schema.text(' more')).doc;
    expect(expectSent(a, b)).toBe(0);
  });

  it('DOCE-COLLAB-6.10 keeps a page in its shared type when a block goes in before its first', () => {
    const a = file([table('b000000', 'cell text')]);
    const b = file(
      [table('b000000', 'cell text')],
      [{ type: 'paragraph', attrs: { id: 'p0000002' }, content: [{ type: 'text', text: 'New' }] }],
    );
    expect(expectSent(a, b)).toBe(0);
  });

  it('DOCE-COLLAB-6.10 keeps each footnote’s entry in its own shared type when one goes in before it', () => {
    const footnote = (index: number, text: string) => ({
      type: 'footnote',
      attrs: { id: `fn-000${String(index)}`, elementId: `e000000${String(index)}` },
      content: [words(text)],
    });
    const a = pages(loneParagraph(words('one '), footnote(1, 'Old note.'), words(' two')));
    const b = pages(
      loneParagraph(
        words('one '),
        footnote(2, 'New.'),
        words(' '),
        footnote(1, 'Old note.'),
        words(' two'),
      ),
    );
    expect(expectSent(a, b)).toBe(0);
  });
});
