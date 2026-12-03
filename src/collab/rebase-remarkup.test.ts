// A change of a block's type moved after changes from elsewhere (DOCE-COLLAB-4.8): made again
// where the shared steps put it, or dropped where that place cannot hold the type.

import { wrapIn } from 'prosemirror-commands';
import { Fragment, type Node, type NodeType, Slice } from 'prosemirror-model';
import { wrapInList } from 'prosemirror-schema-list';
import { EditorState, TextSelection } from 'prosemirror-state';
import { ReplaceStep, Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import tableSimple from '../../test/fixtures/documents/table-simple.json' with { type: 'json' };
import type { DocumentFile } from '../model/index.js';
import { keptTextStep } from './kept-text.js';
import { rebaseSteps } from './rebase.js';

// The layouts a rebase that also reaches today's tree layout is tested on.
const LAYOUTS = ['flow', 'tree'] as const;

const BASE = readFixture({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text: 'one' }] },
      ],
    },
  ],
} as DocumentFile);

const startOf = (doc: Node, text: string) => {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isTextblock && node.textContent === text) found = pos;
    return found < 0;
  });
  return found;
};

describe('local steps moved after shared ones (DOCE-COLLAB-4.8)', () => {
  it('drops a change of type the place the shared steps moved its block to cannot take', () => {
    const local = new Transform(BASE).setNodeMarkup(startOf(BASE, 'one'), schema.nodes['heading'], {
      level: 1,
      dataId: 'a0000001',
    }).steps;
    let state = EditorState.create({ doc: BASE });
    state = state.apply(
      state.tr.setSelection(TextSelection.create(BASE, startOf(BASE, 'one') + 1)),
    );
    const shared: Transform['steps'] = [];
    wrapInList(schema.nodes['bullet_list'] as never)(state, (tr) => shared.push(...tr.steps));
    const tr = new Transform(BASE);
    expect(() => rebaseSteps(tr, { base: BASE, local, shared })).not.toThrow();
    expect(tr.doc.check()).toBeUndefined();
  });
});

const MOVED = readFixture({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        { type: 'paragraph', attrs: { id: 'b0000001' }, content: [{ type: 'text', text: 'one' }] },
        { type: 'paragraph', attrs: { id: 'b0000002' }, content: [{ type: 'text', text: 'two' }] },
        {
          type: 'bullet_list',
          attrs: { id: 'b0000003' },
          content: [
            {
              type: 'list_item',
              attrs: { id: 'b0000004' },
              content: [
                {
                  type: 'paragraph',
                  attrs: { id: 'b0000005' },
                  content: [{ type: 'text', text: 'three' }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as DocumentFile);

// The shared steps as a replay reads them: one replacement of the run from 'one' to the list, with
// 'one' wrapped in a quote and 'three' lifted out of its list, its text kept in place.
function movedRun(): ReplaceStep {
  const one = startOf(MOVED, 'one');
  const $one = MOVED.resolve(one);
  const container = $one.parent;
  const to = $one.end();
  const [first, second, list] = [0, 1, 2].map((index) => container.child(index));
  const lifted = list?.firstChild?.firstChild;
  const blockquote = schema.nodes['blockquote'] as NodeType;
  const content = Fragment.from([blockquote.create(null, first), second, lifted] as Node[]);
  const step = keptTextStep(
    container,
    { from: one, to, removed: MOVED.slice(one, to).content },
    new Slice(content, 0, 0),
  );
  if (!step) throw new Error('no kept-text step');
  return step;
}

describe('positions between blocks a replaced run keeps (DOCE-COLLAB-4.8)', () => {
  it('maps a position between two kept blocks between them', () => {
    const step = movedRun();
    const afterTwo = startOf(MOVED, 'two') + 5;
    const doc = step.apply(MOVED).doc as Node;
    const mapped = step.getMap().mapResult(afterTwo, -1);
    expect(mapped.deleted).toBe(false);
    expect(mapped.pos).toBe(startOf(doc, 'two') + 5);
  });

  it('keeps a local deletion that ends between two kept blocks', () => {
    const local = new Transform(MOVED).delete(
      startOf(MOVED, 'one') + 2,
      startOf(MOVED, 'two') + 5,
    ).steps;
    const tr = new Transform(local.reduce((doc, step) => step.apply(doc).doc as Node, MOVED));
    const rebased = rebaseSteps(tr, { base: MOVED, local, shared: [movedRun()], flow: true });
    expect(rebased?.lost).toBe(false);
    expect(tr.doc.textBetween(0, tr.doc.content.size, '|')).toBe('o|three');
  });
});

describe('letters a replaced run only happens to share (DOCE-COLLAB-4.8)', () => {
  const para = (id: string, text: string) => ({
    type: 'paragraph',
    attrs: { id },
    content: [{ type: 'text', text }],
  });
  const BEFORE = readFixture({
    formatVersion: 1,
    sections: [{ name: null, content: [para('c0000001', 'hello word'), para('c0000002', 'x')] }],
  } as DocumentFile);

  it('keeps a letter another writer typed out of a local deletion of a word they deleted', () => {
    const hello = startOf(BEFORE, 'hello word');
    const $hello = BEFORE.resolve(hello);
    const container = $hello.parent;
    const [first, second] = [container.child(0), container.child(1)];
    const blockquote = schema.nodes['blockquote'] as NodeType;
    const content = Fragment.from([
      blockquote.create(null, first.cut(0, 'hello '.length + 2)),
      second.copy(Fragment.from(schema.text('rx'))),
    ]);
    const to = $hello.end();
    const shared = keptTextStep(
      container,
      { from: hello, to, removed: BEFORE.slice(hello, to).content },
      new Slice(content, 0, 0),
    );
    const word = hello + 1 + 'hello '.length;
    const local = new Transform(BEFORE).delete(word, word + 'word'.length).steps;
    const tr = new Transform(local.reduce((doc, step) => step.apply(doc).doc as Node, BEFORE));
    rebaseSteps(tr, { base: BEFORE, local, shared: shared ? [shared] : [], flow: true });
    expect(tr.doc.textBetween(0, tr.doc.content.size, '|')).toBe('hello |rx');
  });
});

describe('a local deletion across blocks that no longer applies (DOCE-COLLAB-4.13)', () => {
  const para = (id: string, text: string) => ({
    type: 'paragraph',
    attrs: { id },
    content: [{ type: 'text', text }],
  });
  const BEFORE = readFixture({
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          {
            type: 'table',
            attrs: { id: 'f0000001' },
            content: [
              {
                type: 'table_row',
                attrs: { id: 'f0000002' },
                content: [
                  {
                    type: 'table_cell',
                    attrs: { id: 'f0000003' },
                    content: [para('f0000004', 'abc')],
                  },
                ],
              },
            ],
          },
          para('f0000005', 'def'),
          para('f0000006', 'ghi'),
        ],
      },
    ],
  } as unknown as DocumentFile);

  it('DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 deletes its text again where the other writer quoted the block it joined', () => {
    const local = new Transform(BEFORE).delete(
      startOf(BEFORE, 'abc') + 2,
      startOf(BEFORE, 'def') + 1,
    ).steps;
    let state = EditorState.create({ doc: BEFORE });
    const def = startOf(BEFORE, 'def') + 1;
    state = state.apply(state.tr.setSelection(TextSelection.create(BEFORE, def)));
    const shared: Transform['steps'] = [];
    wrapIn(schema.nodes['blockquote'] as never)(state, (tr) => shared.push(...tr.steps));
    const tr = new Transform(local.reduce((doc, step) => step.apply(doc).doc as Node, BEFORE));
    const rebased = rebaseSteps(tr, { base: BEFORE, local, shared, flow: true });
    expect(rebased?.lost).toBe(false);
    expect(tr.doc.textBetween(0, tr.doc.content.size, '|')).toBe('|a|def|ghi');
  });
});

describe('a local join whose ends another writer split apart (DOCE-COLLAB-4.13)', () => {
  const para = (id: string, text: string) => ({
    type: 'paragraph',
    attrs: { id },
    content: [{ type: 'text', text }],
  });
  const BASE_SPLIT = readFixture({
    formatVersion: 1,
    sections: [
      { name: null, content: [para('g0000001', 'aaaa bbbb cccc'), para('g0000002', 'dddd')] },
    ],
  } as DocumentFile);
  const begins = (doc: Node, text: string) => {
    let found = -1;
    doc.descendants((node, pos) => {
      if (found < 0 && node.isTextblock && node.textContent.startsWith(text)) found = pos;
      return found < 0;
    });
    return found;
  };

  it.each(LAYOUTS)(
    'DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 deletes none of the text between its mapped ends, on the %s layout',
    (layout) => {
      const one = begins(BASE_SPLIT, 'aaaa');
      const local = new Transform(BASE_SPLIT).split(one + 6);
      const part = begins(local.doc, 'bbbb');
      local.setNodeMarkup(part, undefined, {
        ...local.doc.nodeAt(part)?.attrs,
        dataId: 'g0000003',
      });
      local.insert(part + 6, schema.text('X'));
      local.join(begins(local.doc, 'dddd'));
      const $one = BASE_SPLIT.resolve(one);
      const first = $one.nodeAfter as Node;
      const split = Fragment.from([
        first.cut(0, 10),
        first.type.create({ ...first.attrs, dataId: 'g0000004' }, first.content.cut(10)),
      ]);
      const to = one + first.nodeSize;
      const shared = keptTextStep(
        $one.parent,
        { from: one, to, removed: BASE_SPLIT.slice(one, to).content },
        new Slice(split, 0, 0),
      );
      const tr = new Transform(local.doc);
      const rebased = rebaseSteps(tr, {
        base: BASE_SPLIT,
        local: local.steps,
        shared: shared ? [shared] : [],
        flow: layout === 'flow',
      });
      expect(tr.doc.textBetween(0, tr.doc.content.size, '|')).toBe('aaaa |bbbb |Xcccc|dddd');
      expect(rebased?.lost).toBe(true);
    },
  );
});

describe('a local deletion from the first block of a flow, keeping typing inside it (DOCE-COLLAB-4.13)', () => {
  const para = (id: string, text: string) => ({
    type: 'paragraph',
    attrs: { id },
    content: [{ type: 'text', text }],
  });
  const NESTED = readFixture({
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          para('h0000001', 'aaaa'),
          {
            type: 'bulletList',
            attrs: { id: 'h0000002' },
            content: [
              {
                type: 'listItem',
                attrs: { id: 'h0000003' },
                content: [
                  para('h0000004', 'bbbb'),
                  {
                    type: 'orderedList',
                    attrs: { id: 'h0000005' },
                    content: [
                      {
                        type: 'listItem',
                        attrs: { id: 'h0000006' },
                        content: [para('h0000007', 'cccc')],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as unknown as DocumentFile);
  const count = (doc: Node, type: string) => {
    let found = 0;
    doc.descendants((node) => {
      if (node.type.name === type) found += 1;
      return !node.isTextblock;
    });
    return found;
  };

  it('DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 opens the blocks its range opened once, on the same page', () => {
    // As the editor deletes from the start of the first block to the start of a nested item: the
    // range opens at the flow container, and the slice opens it, its list and its item again.
    const content = NESTED.resolve(startOf(NESTED, 'aaaa')).before();
    const nested = startOf(NESTED, 'bbbb') + 6;
    const container = NESTED.nodeAt(content) as Node;
    const list = container.child(1);
    const item = list.child(0);
    const empty = item.child(0).type.create();
    const opened = container.copy(
      Fragment.from(list.copy(Fragment.from(item.copy(Fragment.from(empty))))),
    );
    const local = [new ReplaceStep(content, nested, new Slice(Fragment.from(opened), 0, 3))];
    const shared = new Transform(NESTED).insert(
      startOf(NESTED, 'bbbb') + 3,
      schema.text('X'),
    ).steps;
    const tr = new Transform(local.reduce((doc, step) => step.apply(doc).doc as Node, NESTED));
    const rebased = rebaseSteps(tr, { base: NESTED, local, shared, flow: true });
    expect(rebased?.lost).toBe(false);
    expect(count(tr.doc, 'page')).toBe(1);
    expect(tr.doc.textBetween(0, tr.doc.content.size, '|')).toMatch(/^\|*X\|+cccc$/u);
  });
});

describe('typing whose block the shared steps replaced, refitted (DOCE-COLLAB-4.13)', () => {
  const TABLE = readFixture(tableSimple as unknown as DocumentFile);
  const unnamed = (doc: Node) => {
    let found = 0;
    doc.descendants((node) => {
      if (node.type.spec.attrs?.['dataId'] && !node.isInline && node.attrs['dataId'] === null)
        found += node.type.name === 'table_figure' ? 0 : 1;
      return true;
    });
    return found;
  };

  it.each(LAYOUTS)(
    'DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 puts it in the block that took its place, making up no blocks, on the %s layout',
    (layout) => {
      const caption = startOf(TABLE, 'Weekly rainfall');
      const node = TABLE.nodeAt(caption) as Node;
      const local = new Transform(TABLE).insert(caption + 1, schema.text('X')).steps;
      // Another writer's change gives the caption a new identity, as a deletion into it can.
      const fresh = node.type.create({ ...node.attrs, dataId: 'c0000099' });
      const shared = new Transform(TABLE).replaceWith(
        caption,
        caption + node.nodeSize,
        fresh,
      ).steps;
      const tr = new Transform(local.reduce((doc, step) => step.apply(doc).doc as Node, TABLE));
      const rebased = rebaseSteps(tr, { base: TABLE, local, shared, flow: layout === 'flow' });
      expect(rebased?.lost).toBe(false);
      const room = shared.reduce((doc, step) => step.apply(doc).doc as Node, TABLE);
      expect(unnamed(tr.doc)).toBe(unnamed(room));
      expect(startOf(tr.doc, 'X')).toBe(caption);
    },
  );
});

describe('a local deletion of the writer’s own typing between texts another writer typed (DOCE-COLLAB-4.13)', () => {
  it.each(LAYOUTS)(
    'DOCE-COLLAB-4.13 deletes it, though their two texts touch around it, on the %s layout',
    (layout) => {
      const base = readFixture({
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              {
                type: 'paragraph',
                attrs: { id: 'a0000001' },
                content: [{ type: 'text', text: 'abcdef' }],
              },
            ],
          },
        ],
      } as DocumentFile);
      const text = startOf(base, 'abcdef') + 1;
      const local = new Transform(base)
        .insert(text + 3, schema.text('MN'))
        .delete(text + 3, text + 5).steps;
      // The other writer replaced c, then d: their two texts touch, and the typing lands between.
      const shared = new Transform(base)
        .replaceWith(text + 2, text + 3, schema.text('XX'))
        .replaceWith(text + 4, text + 5, schema.text('YY')).steps;
      const tr = new Transform(local.reduce((doc, each) => each.apply(doc).doc as Node, base));
      rebaseSteps(tr, { base, local, shared, flow: layout === 'flow' });
      expect(tr.doc.textBetween(0, tr.doc.content.size)).toBe('abXXYYef');
    },
  );
});

describe('typing made again in a block whose text another writer replaced (DOCE-COLLAB-4.13)', () => {
  it('DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 never lands inside the writer’s own typing made again before it', () => {
    const base = readFixture({
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'a0000001' },
              content: [{ type: 'text', text: 'abcdef' }],
            },
          ],
        },
      ],
    } as DocumentFile);
    const text = startOf(base, 'abcdef') + 1;
    const local = new Transform(base)
      .insert(text + 4, schema.text('PQ'))
      .insert(text + 3, schema.text('XY')).steps;
    const shared = new Transform(base).delete(text + 1, text + 5).steps;
    const tr = new Transform(local.reduce((doc, each) => each.apply(doc).doc as Node, base));
    rebaseSteps(tr, { base, local, shared, flow: true });
    const result = tr.doc.textBetween(0, tr.doc.content.size);
    expect([result.includes('PQ'), result.includes('XY')]).toEqual([true, true]);
  });
});

describe('a local split in typing whose block another writer deleted (DOCE-COLLAB-4.13)', () => {
  it.each(LAYOUTS)(
    'DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 splits the typing where the writer did, in the block made around it, on the %s layout',
    (layout) => {
      const paragraph = (id: string, text: string) => ({
        type: 'paragraph',
        attrs: { id },
        content: text ? [{ type: 'text', text }] : [],
      });
      const base = readFixture({
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              paragraph('a0000001', 'one'),
              paragraph('a0000002', ''),
              paragraph('a0000003', 'three'),
            ],
          },
        ],
      } as DocumentFile);
      const empty = startOf(base, 'one') + 5;
      const local = new Transform(base)
        .insert(empty + 1, schema.text('abcdef'))
        .split(empty + 6).steps;
      const shared = new Transform(base).delete(empty, empty + 2).steps;
      const tr = new Transform(local.reduce((doc, each) => each.apply(doc).doc as Node, base));
      rebaseSteps(tr, { base, local, shared, flow: layout === 'flow' });
      const texts: string[] = [];
      tr.doc.descendants((node) => {
        if (node.isTextblock) texts.push(node.textContent);
        return !node.isTextblock;
      });
      expect(texts.filter((text) => text.length > 0)).toEqual(['one', 'abcde', 'f', 'three']);
    },
  );
});

describe('typing inside text another writer deleted from its block (DOCE-COLLAB-4.13)', () => {
  it('DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 goes where the deleted text was, never inside the text after it', () => {
    const base = readFixture({
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'a0000001' },
              content: [{ type: 'text', text: 'Item with abc a word after' }],
            },
          ],
        },
      ],
    } as DocumentFile);
    const text = startOf(base, 'Item with abc a word after') + 1;
    const local = new Transform(base).insert(text + 4, schema.text('Q')).steps;
    const shared = new Transform(base).delete(text, text + 16).steps;
    const tr = new Transform(local.reduce((doc, each) => each.apply(doc).doc as Node, base));
    rebaseSteps(tr, { base, local, shared, flow: true });
    expect(tr.doc.textBetween(0, tr.doc.content.size)).toBe('Qword after');
  });
});
