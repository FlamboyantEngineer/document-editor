import * as Y from '@y/y';
import { splitBlock } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { headlessEditor, readFixture } from '../../test/collab-fixtures.js';
import { positionOf } from '../../test/flow-edits.js';
import { assignElementIds } from '../engine/element-ids.js';
import type { DocumentFile } from '../model/index.js';
import { CONTENT_TYPE } from './delta.js';
import { fromRelativeJSON, toRelativeJSON } from './relative-positions.js';

// A paragraph with text before a template variable, whose text the template's value fills.
const flowRoot = (type: Y.Type) => ({ type, layout: 'flow' as const });

const FILE = {
  formatVersion: 1 as const,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [
            { type: 'text', text: 'Dear ' },
            { type: 'variable', attrs: { key: 'name' }, content: [{ type: 'text', text: 'Ada' }] },
            { type: 'text', text: ', hello.' },
          ],
        },
      ],
    },
  ],
};

// A paragraph, a table with a caption and one cell, a list and a paragraph, as a flow holds them.
const TABLE = {
  formatVersion: 1 as const,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'a0000002' },
          content: [{ type: 'text', text: 'Before' }],
        },
        {
          type: 'table',
          attrs: { id: 't0000001' },
          content: [
            { type: 'caption', content: [{ type: 'text', text: 'Caption' }] },
            {
              type: 'tableRow',
              attrs: { id: 'r0000001' },
              content: [
                {
                  type: 'tableCell',
                  attrs: { id: 'c0000001' },
                  content: [
                    {
                      type: 'paragraph',
                      attrs: { id: 'a0000003' },
                      content: [{ type: 'text', text: 'Cell' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: 'bulletList',
          attrs: { id: 'b0000001' },
          content: [
            {
              type: 'listItem',
              attrs: { id: 'l0000001' },
              content: [
                {
                  type: 'paragraph',
                  attrs: { id: 'a0000004' },
                  content: [{ type: 'text', text: 'Item' }],
                },
              ],
            },
          ],
        },
        {
          type: 'paragraph',
          attrs: { id: 'a0000005' },
          content: [{ type: 'text', text: 'After' }],
        },
      ],
    },
  ],
} as unknown as DocumentFile;

describe('relative positions', () => {
  it.each(['tree', 'flow'] as const)(
    'DOCE-COLLAB-1.5 DOCE-COLLAB-6.10 names a caret inside a template variable that follows text (%s layout)',
    (layout) => {
      const editor = headlessEditor(readFixture(FILE), { layout });
      const { doc } = editor.state;
      const root = editor.doc.get(CONTENT_TYPE);
      let inside = -1;
      let after = -1;
      doc.descendants((node, pos) => {
        if (node.type.name === 'template_variable') inside = pos + 2;
        if (node.isText && node.text === ', hello.') after = pos + 3;
      });
      for (const pos of [inside, after]) {
        const json = toRelativeJSON({ type: root, layout }, doc, pos);
        expect(json).not.toBeNull();
        expect(fromRelativeJSON({ type: root, layout }, doc, json)).toBe(pos);
      }
      editor.destroy();
    },
  );

  it('DOCE-COLLAB-1.5 DOCE-COLLAB-6.10 names every place of a flow, in text, tables and between blocks', () => {
    const editor = headlessEditor(readFixture(TABLE), { layout: 'flow' });
    const { doc } = editor.state;
    const root = editor.doc.get(CONTENT_TYPE);
    for (let pos = 0; pos <= doc.content.size; pos += 1) {
      const json = toRelativeJSON(flowRoot(root), doc, pos);
      if (json === null) continue;
      const back = fromRelativeJSON(flowRoot(root), doc, json);
      // A place inside text comes back where it was; one between blocks comes back before the block
      // after it, which may sit inside a wrapper.
      if (doc.resolve(pos).parent.inlineContent) expect(back, `at ${String(pos)}`).toBe(pos);
      else expect(back, `at ${String(pos)}`).not.toBeNull();
    }
    for (const text of ['Before', 'Cell', 'After']) {
      const pos = positionOf(doc, text) + 2;
      expect(fromRelativeJSON(flowRoot(root), doc, toRelativeJSON(flowRoot(root), doc, pos))).toBe(
        pos,
      );
    }
    editor.destroy();
  });

  it('DOCE-COLLAB-1.5 DOCE-COLLAB-6.10 keeps a caret at a block’s end in its block when another writer splits there', () => {
    const ada = headlessEditor(readFixture(TABLE), { layout: 'flow' });
    const shared = new Y.Doc();
    Y.applyUpdate(shared, Y.encodeStateAsUpdate(ada.doc));
    const grace = headlessEditor(ada.state.doc, { doc: shared, layout: 'flow' });
    const end = positionOf(ada.state.doc, 'Before') + 'Before'.length;
    const json = toRelativeJSON(flowRoot(ada.doc.get(CONTENT_TYPE)), ada.state.doc, end);
    // Grace presses Enter at the end of the same paragraph and types in the new one.
    const at = positionOf(grace.state.doc, 'Before') + 'Before'.length;
    grace.dispatch(grace.state.tr.setSelection(TextSelection.create(grace.state.doc, at)));
    splitBlock(grace.state, (tr) => {
      assignElementIds(tr, {});
      grace.dispatch(tr);
    });
    grace.dispatch(grace.state.tr.insertText('New'));
    Y.applyUpdate(ada.doc, Y.encodeStateAsUpdate(grace.doc));
    const doc: Node = ada.state.doc;
    const back = fromRelativeJSON(flowRoot(ada.doc.get(CONTENT_TYPE)), doc, json);
    expect(back).toBe(positionOf(doc, 'Before') + 'Before'.length);
    ada.destroy();
    grace.destroy();
  });
});
