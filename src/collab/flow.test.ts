// The room's flowing layout (DOCE-COLLAB-6.10), read and written on its own, before the binding
// uses it: each textblock a marker and its text, wrappers an attribute, a split, a join or a change
// of type one marker inserted, deleted or changed.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyUpdate,
  ContentString,
  ContentType,
  Doc,
  encodeStateAsUpdate,
  Item,
  iterateStructsByIdSet,
  type Transaction,
  Type,
} from '@y/y';
import { create as createDelta } from 'lib0/delta';
import { Fragment, type Node, Slice } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import { expectInstance, expectPresent } from '../../test/narrowing.js';
import { parseDocumentFile } from '../../test/stored-files.js';
import { writeDocumentFile } from '../model/format/document-format-write.js';
import type { DocumentFile, StoredNode } from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { updateRoomDocument } from './convert.js';
import { readContent, writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { flowBlocksOf } from './flow.js';
import { applyDocumentChange } from './flow-settle.js';
import { sendRoomDocument } from './offline.js';
import { IN_KEY, MARKER, TYPE_KEY } from './room-layout.js';

const fixtures = join(import.meta.dirname, '../../test/fixtures/documents');
const documents = readdirSync(fixtures)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => ({
    name: file.slice(0, -'.json'.length),
    file: parseDocumentFile(readFileSync(join(fixtures, file), 'utf8'), file),
  }));

const text = (words: string) => [{ type: 'text', text: words }];
const paragraph = (id: string, words: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: text(words),
});
const item = (id: string, words: string, inner = 'p' + id.slice(1)) => ({
  type: 'listItem',
  attrs: { id },
  content: [paragraph(inner, words)],
});
const file = (content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content }],
});

// The room of a document in the flowing layout, its content type, and a second client synced to it.
function room(doc: Node) {
  const ada = new Doc();
  ada.clientID = 1;
  const grace = new Doc();
  grace.clientID = 2;
  writeContent(ada.get('content'), doc);
  applyUpdate(grace, encodeStateAsUpdate(ada));
  return { ada, grace };
}

const read = (doc: Doc) => readContent(schema, doc.get('content'));

// Delivers each client's changes to the other.
function sync(...docs: Doc[]) {
  for (const from of docs)
    for (const to of docs) if (from !== to) applyUpdate(to, encodeStateAsUpdate(from));
}
const below = (type: Type, index: number): Type => {
  const child: unknown = type.get(index);
  return expectInstance(child, Type);
};

// The section body's flow: the content's section, its page, then the page's content.
function bodyOf(doc: Doc): Type {
  return below(below(below(doc.get('content'), 0), 0), 1);
}

// The blocks of a document as "type id: text", nested blocks inside their wrapper's brackets.
function outline(node: Node): string[] {
  const lines: string[] = [];
  node.descendants((child) => {
    if (!child.isTextblock) return true;
    lines.push(`${child.type.name} ${String(child.attrs['dataId'])}: ${child.textContent}`);
    return false;
  });
  return lines;
}

function ids(node: Node): string[] {
  const found: string[] = [];
  node.descendants((child) => {
    const id: unknown = child.attrs['dataId'];
    if (isString(id) && id !== '') found.push(id);
  });
  return found;
}

// Counts the text items a transaction deleted.
function deletedTextIn(doc: Doc, change: () => void): number {
  let deleted = 0;
  const count = (transaction: Transaction) => {
    iterateStructsByIdSet(transaction, transaction.deleteSet, (struct) => {
      if (struct instanceof Item && struct.content instanceof ContentString)
        deleted += struct.length;
    });
  };
  doc.on('afterTransaction', count);
  doc.transact(change);
  doc.off('afterTransaction', count);
  return deleted;
}

const TWO = readFixture(
  file([paragraph('a0000001', 'one two'), paragraph('a0000002', 'three four')]),
);

const cellOf = (client: Doc): Type => {
  const walk = (type: Type): Type | null => {
    if (String(type.name) === 'table_cell') return type;
    for (let at = type._start; at !== null; at = at.right) {
      const found = !at.deleted && at.content instanceof ContentType ? walk(at.content.type) : null;
      if (found) return found;
    }
    return null;
  };
  const cell = walk(client.get('content'));
  if (!cell) throw new Error('No cell.');
  return cell;
};

describe('the flowing room layout', () => {
  it.each(documents)(
    'DOCE-COLLAB-6.10 reads the regression document $name back as it was written',
    ({ file: stored }) => {
      const doc = readFixture(stored);
      const { ada } = room(doc);
      expect(read(ada)?.eq(doc)).toBe(true);
    },
  );

  it('DOCE-COLLAB-6.10 holds lists and quotes as attributes of the blocks they wrap', () => {
    const doc = readFixture(
      file([
        { type: 'bulletList', attrs: { id: 'b0000001' }, content: [item('c0000001', 'Log it')] },
        { type: 'blockquote', attrs: { id: 'b0000002' }, content: [paragraph('a0000001', 'Q')] },
      ]),
    );
    const names = JSON.stringify(bodyOf(room(doc).ada).toDelta({ deep: true }).toJSON());
    expect(names).not.toContain('"name":"bullet_list"');
    expect(names).not.toContain('"name":"blockquote"');
    const [first] = flowBlocksOf(schema, bodyOf(room(doc).ada));
    expect(first?.type?.getAttr(TYPE_KEY)).toBe('paragraph');
    expect(first?.type?.getAttr(IN_KEY)).toEqual([
      { type: 'bullet_list', attrs: { dataId: 'b0000001' } },
      { type: 'list_item', attrs: { dataId: 'c0000001' } },
    ]);
  });

  it('DOCE-COLLAB-6.10 splits, joins and retypes a block without deleting its text', () => {
    const { ada } = room(TWO);
    const body = bodyOf(ada);
    const split = createDelta()
      .retain(4)
      .insert([
        createDelta(MARKER)
          .setAttrs({ [TYPE_KEY]: 'paragraph', dataId: 'a0000003' })
          .done(),
      ])
      .done();
    expect(deletedTextIn(ada, () => body.applyDelta(split))).toBe(0);
    expect(outline(expectPresent(read(ada))).slice(0, 2)).toEqual([
      'paragraph a0000001: one',
      'paragraph a0000003:  two',
    ]);
    const retype = createDelta()
      .retain(4)
      .modify(createDelta().setAttr(TYPE_KEY, 'heading').setAttr('level', 2).done())
      .done();
    expect(deletedTextIn(ada, () => body.applyDelta(retype))).toBe(0);
    const join = createDelta().retain(4).delete(1).done();
    expect(deletedTextIn(ada, () => body.applyDelta(join))).toBe(0);
    expect(outline(expectPresent(read(ada)))).toEqual([
      'paragraph a0000001: one two',
      'paragraph a0000002: three four',
    ]);
  });

  it('DOCE-COLLAB-6.10 keeps text typed in a paragraph another writer deletes, at the end of the paragraph before', () => {
    const { ada, grace } = room(TWO);
    // Ada deletes the second paragraph, marker and text; Grace types inside it meanwhile.
    bodyOf(ada).applyDelta(createDelta().retain(8).delete(11).done());
    bodyOf(grace).applyDelta(createDelta().retain(14).insert('GRACE ').done());
    sync(ada, grace);
    expect(outline(expectPresent(read(ada)))).toEqual(['paragraph a0000001: one twoGRACE ']);
    expect(read(grace)?.eq(expectPresent(read(ada)))).toBe(true);
  });

  it('DOCE-COLLAB-6.10 reads text with no marker before it as a paragraph every reader names alike', () => {
    const { ada, grace } = room(TWO);
    // Ada deletes the first paragraph; Grace types inside it meanwhile.
    bodyOf(ada).applyDelta(createDelta().delete(8).done());
    bodyOf(grace).applyDelta(createDelta().retain(4).insert('GRACE ').done());
    sync(ada, grace);
    const [kept, next] = outline(expectPresent(read(ada)));
    expect(kept).toMatch(/^paragraph [0-9a-f]{8}: GRACE $/);
    expect(next).toBe('paragraph a0000002: three four');
    expect(read(grace)?.eq(expectPresent(read(ada)))).toBe(true);
  });

  it('DOCE-COLLAB-6.10 names the later group of a list split by another writer’s change alike on every client', () => {
    const doc = readFixture(
      file([
        {
          type: 'bulletList',
          attrs: { id: 'b0000001' },
          content: [item('c0000001', 'one'), item('c0000002', 'two'), item('c0000003', 'three')],
        },
      ]),
    );
    const { ada, grace } = room(doc);
    // Ada takes the second item out of the list; Grace changes nothing but reads after.
    bodyOf(ada).applyDelta(
      createDelta().retain(4).modify(createDelta().deleteAttr(IN_KEY).done()).done(),
    );
    sync(ada, grace);
    const held = expectPresent(read(ada));
    expect(held.eq(expectPresent(read(grace)))).toBe(true);
    const lists: string[] = [];
    held.descendants((child) => {
      if (child.type.name === 'bullet_list') lists.push(String(child.attrs['dataId']));
    });
    expect(lists).toHaveLength(2);
    expect(lists[0]).toBe('b0000001');
    expect(new Set(ids(held)).size).toBe(ids(held).length);
  });

  it.each([
    [
      'nested the next item in it',
      [
        { type: 'bullet_list', attrs: { dataId: 'b0000001' } },
        { type: 'list_item', attrs: { dataId: 'c0000001' } },
        { type: 'bullet_list', attrs: { dataId: 'b0000002' } },
        { type: 'list_item', attrs: { dataId: 'c0000002' } },
      ],
    ],
    [
      'moved the next item’s paragraph into it as a heading',
      [
        { type: 'bullet_list', attrs: { dataId: 'b0000001' } },
        { type: 'list_item', attrs: { dataId: 'c0000001' } },
      ],
      'heading',
    ],
  ])(
    'DOCE-COLLAB-6.10 reads a list item whose paragraph one writer deleted while another %s as an item led by that paragraph',
    (_name, wrappers, retyped?: string) => {
      const doc = readFixture(
        file([
          {
            type: 'bulletList',
            attrs: { id: 'b0000001' },
            content: [item('c0000001', 'one'), item('c0000002', 'two')],
          },
        ]),
      );
      const { ada, grace } = room(doc);
      bodyOf(ada).applyDelta(createDelta().delete(4).done());
      const moved = createDelta().setAttr(IN_KEY, wrappers);
      if (retyped) moved.setAttr(TYPE_KEY, retyped).setAttr('level', 2);
      bodyOf(grace).applyDelta(createDelta().retain(4).modify(moved.done()).done());
      sync(ada, grace);
      const held = expectPresent(read(ada));
      expect(held.check()).toBeUndefined();
      expect(outline(held)).toEqual(['paragraph p0000002: two']);
      const lists: string[] = [];
      held.descendants((child) => {
        if (child.type.name === 'list_item') lists.push(String(child.attrs['dataId']));
      });
      expect(lists).toEqual(['c0000001']);
      expect(held.eq(expectPresent(read(grace)))).toBe(true);
    },
  );

  it('DOCE-COLLAB-6.10 reads a table left first in a list item as a block after the list', () => {
    const table = {
      type: 'table',
      attrs: { id: 'd0000001' },
      content: [
        {
          type: 'tableRow',
          attrs: { id: 'd0000002' },
          content: [
            {
              type: 'tableCell',
              attrs: { id: 'd0000003' },
              content: [paragraph('a0000009', 'cell')],
            },
          ],
        },
      ],
    };
    const doc = readFixture(
      file([
        {
          type: 'bulletList',
          attrs: { id: 'b0000001' },
          content: [
            {
              type: 'listItem',
              attrs: { id: 'c0000001' },
              content: [paragraph('p0000001', 'one'), table],
            },
            item('c0000002', 'two'),
          ],
        },
      ]),
    );
    const { ada, grace } = room(doc);
    // Ada deletes the item's paragraph, marker and text, as a join with a block before it would.
    bodyOf(ada).applyDelta(createDelta().delete(4).done());
    sync(ada, grace);
    const held = expectPresent(read(ada));
    expect(held.check()).toBeUndefined();
    const body = expectPresent(held.firstChild?.firstChild?.child(1)).content;
    expect(body.childCount).toBe(2);
    expect(body.child(0).type.name).toBe('table_figure');
    expect(body.child(1).type.name).toBe('bullet_list');
    expect(outline(held).slice(-2)).toEqual([
      'paragraph a0000009: cell',
      'paragraph p0000002: two',
    ]);
    expect(held.eq(expectPresent(read(grace)))).toBe(true);
  });

  it('DOCE-COLLAB-6.10 writes a list’s later group with its own id before a change that adds to it', () => {
    const doc = readFixture(
      file([
        {
          type: 'bulletList',
          attrs: { id: 'b0000001' },
          content: [item('c0000001', 'one'), item('c0000002', 'two'), item('c0000003', 'three')],
        },
      ]),
    );
    const { ada } = room(doc);
    // Another writer took the second item out of the list, leaving the list's items in two groups.
    bodyOf(ada).applyDelta(
      createDelta().retain(4).modify(createDelta().deleteAttr(IN_KEY).done()).done(),
    );
    const before = expectPresent(read(ada));
    let end = -1;
    before.descendants((node, pos) => {
      if (node.type.name === 'bullet_list') end = pos + node.nodeSize - 1;
    });
    const added = expectPresent(
      schema.nodes['list_item']?.create({ dataId: 'c0000004' }, [
        expectPresent(
          schema.nodes['paragraph']?.create({ dataId: 'p0000004' }, schema.text('four')),
        ),
      ]),
    );
    const after = before
      .copy(before.content)
      .replace(end, end, new Slice(Fragment.from(added), 0, 0));
    const change = diffNodes(before, after);
    const type = ada.get('content');
    ada.transact(() => {
      applyDocumentChange(type, schema, change);
    });
    expect(read(ada)?.toJSON()).toEqual(after.toJSON());
  });

  it.each([
    {
      route: 'an unbound session write',
      write: (room: Doc, from: EditorState, to: EditorState) =>
        sendRoomDocument(room, { from, to }),
    },
    {
      route: 'a server write',
      write: (room: Doc, _from: EditorState, to: EditorState) =>
        updateRoomDocument(room, writeDocumentFile(to.doc), { schema }),
    },
  ])('DOCE-COLLAB-6.10 settles a missing marker before $route', ({ write }) => {
    const { ada, grace } = room(
      readFixture(file([paragraph('a0000001', 'First'), paragraph('a0000002', 'Second')])),
    );
    // A concurrent deletion can take the first marker while leaving text another writer typed.
    bodyOf(ada).delete(0, 1);
    const from = EditorState.create({ doc: expectPresent(read(ada)) });
    let end = 0;
    from.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === 'First') end = pos + node.nodeSize - 1;
    });
    const to = from.apply(from.tr.insertText('!', end));
    write(ada, from, to);
    expect(outline(expectPresent(read(ada)))).toEqual(outline(to.doc));
    ada.destroy();
    grace.destroy();
  });

  it('DOCE-COLLAB-6.10 reads a cell both writers emptied as one empty paragraph', () => {
    const doc = readFixture(
      file([
        {
          type: 'table',
          attrs: { id: 'b0000001' },
          content: [
            {
              type: 'tableRow',
              attrs: { id: 'b0000002' },
              content: [
                {
                  type: 'tableCell',
                  attrs: { id: 'b0000003' },
                  content: [paragraph('a0000001', 'One'), paragraph('a0000002', 'Two')],
                },
              ],
            },
          ],
        },
      ]),
    );
    const { ada, grace } = room(doc);
    cellOf(ada).applyDelta(createDelta().delete(4).done());
    cellOf(grace).applyDelta(createDelta().retain(4).delete(4).done());
    sync(ada, grace);
    const held = expectPresent(read(ada));
    expect(held.check()).toBeUndefined();
    // The table's caption, then the cell's one paragraph.
    expect(outline(held).slice(1)).toEqual([expect.stringMatching(/^paragraph [0-9a-f]{8}: $/)]);
    expect(held.eq(expectPresent(read(grace)))).toBe(true);
  });

  it('DOCE-COLLAB-6.10 reads a block’s marker without the marks of a format across it', () => {
    const { ada } = room(TWO);
    bodyOf(ada).applyDelta(createDelta().retain(5).retain(5, { strong: {} }).done());
    const held = expectPresent(read(ada));
    expect(held.check()).toBeUndefined();
    expect(outline(held)).toEqual([
      'paragraph a0000001: one two',
      'paragraph a0000002: three four',
    ]);
  });
});
