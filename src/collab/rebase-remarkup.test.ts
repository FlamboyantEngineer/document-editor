// A change of a block's type moved after changes from elsewhere (DOCE-COLLAB-4.8): made again
// where the shared steps put it, or dropped where that place cannot hold the type.

import { wrapIn } from 'prosemirror-commands';
import { Fragment, type Node, type NodeType, Slice } from 'prosemirror-model';
import { wrapInList } from 'prosemirror-schema-list';
import { EditorState, TextSelection } from 'prosemirror-state';
import { type ReplaceStep, Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import type { DocumentFile } from '../model/index.js';
import { keptTextStep } from './kept-text.js';
import { rebaseSteps } from './rebase.js';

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
