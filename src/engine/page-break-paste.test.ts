import { Fragment, type Node, Slice } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { dropHeldPageBreaks } from './page-break-paste.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (value: string): StoredNode => ({ type: 'paragraph', content: [text(value)] });

// A document with a paragraph, a list item and a table cell, the caret in the text `at`.
function stateAt(at: string): EditorState {
  const { doc } = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            paragraph('Body'),
            { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('Item')] }] },
            {
              type: 'table',
              content: [
                { type: 'caption' },
                {
                  type: 'tableRow',
                  content: [{ type: 'tableCell', content: [paragraph('Cell')] }],
                },
              ],
            },
          ],
        },
      ],
    },
    documentSchema,
  );
  let pos = -1;
  doc.descendants((node, offset) => {
    if (pos < 0 && node.isText && node.text === at) pos = offset + 1;
    return pos < 0;
  });
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos) });
}

const {
  page_break: pageBreak,
  paragraph: para,
  list_item: item,
  bullet_list: list,
} = documentSchema.nodes;
const breaks = (content: Fragment) => {
  let count = 0;
  content.descendants((node: Node) => {
    if (node.type === pageBreak) count += 1;
    return true;
  });
  return count;
};

const blocks = () =>
  Fragment.from([
    expectType(para).create(null, documentSchema.text('One')),
    expectType(pageBreak).create(),
    expectType(para).create(null, documentSchema.text('Two')),
  ]);

describe('page breaks pasted (DOCE-FORMAT-1.9)', () => {
  it.each(['Item', 'Cell'])('DOCE-FORMAT-1.9 leaves page breaks out of a paste into a %s', (at) => {
    const pasted = dropHeldPageBreaks(new Slice(blocks(), 0, 0), stateAt(at));
    expect(breaks(pasted.content)).toBe(0);
    expect(pasted.content.textBetween(0, pasted.content.size, '|')).toBe('One|Two');
  });

  it('DOCE-FORMAT-1.9 keeps page breaks pasted in the section flow, but not in a pasted list item', () => {
    const state = stateAt('Body');
    const flow = new Slice(blocks(), 0, 0);
    expect(dropHeldPageBreaks(flow, state)).toBe(flow);
    const held = expectType(list).create(null, expectType(item).create(null, blocks()));
    const pasted = dropHeldPageBreaks(new Slice(Fragment.from(held), 0, 0), state);
    expect(breaks(pasted.content)).toBe(0);
  });
});

function expectType<T>(type: T | undefined): T {
  expect(type).toBeDefined();
  if (type === undefined) throw new Error('The schema should have the type.');
  return type;
}
