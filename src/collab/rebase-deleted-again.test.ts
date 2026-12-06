// A deletion of a table, made while another writer's deletion of its later rows waits, after the
// writer typed in a block that deletion takes (DOCE-COLLAB-4.13): rebased after it, every unit of
// text the writer deleted goes, though the table's range now ends inside the table.

import { type Node, Slice } from 'prosemirror-model';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { type Step, Transform } from 'prosemirror-transform';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { createDocumentEditing } from '../engine/document-editing.js';
import type { StoredNode } from '../model/index.js';
import { keptTextStep } from './kept-text.js';
import { rebaseSteps } from './rebase.js';

const paragraph = (id: string, text: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: text ? [{ type: 'text', text }] : [],
});

const cell = (id: string, ...content: StoredNode[]): StoredNode => ({
  type: 'tableCell',
  attrs: { id },
  content,
});

// A table whose second row's last cell holds three paragraphs, a page break and a paragraph, and a
// second table with a caption. In `after`, another writer deleted from inside that cell into the
// second caption: the cell keeps one new paragraph holding `kept`, and the row after goes.
function file(after: { kept: string } | null): Node {
  const notes = after
    ? [paragraph('b0000001', after.kept)]
    : [
        paragraph('a0000017', 'A brass'),
        paragraph('a0000018', 'hangs'),
        paragraph('a0000019', 'beside'),
      ];
  const allRows: [string, ...StoredNode[]][] = [
    [
      'a0000003',
      cell('a0000004', paragraph('a0000005', 'Day')),
      cell('a0000006', paragraph('a0000007', 'Rain')),
    ],
    ['a0000010', cell('a0000011', paragraph('a0000012', 'Zero')), cell('a0000016', ...notes)],
    [
      'a0000020',
      cell('a0000021', paragraph('a0000022', 'Four')),
      cell('a0000025', paragraph('a0000026', 'Fog')),
    ],
  ];
  const rows = allRows.slice(0, after ? 2 : 3);
  return readFixture({
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          paragraph('a0000001', 'Tables'),
          {
            type: 'table',
            attrs: { id: 'a0000002' },
            content: [
              { type: 'caption', content: [{ type: 'text', text: 'Weekly rainfall' }] },
              ...rows.map(([id, ...cells]) => ({
                type: 'tableRow',
                attrs: { id },
                content: cells,
              })),
            ],
          },
          ...(after
            ? []
            : [{ type: 'pageBreak', attrs: { id: 'a0000030' } }, paragraph('a0000031', 'Between')]),
          {
            type: 'table',
            attrs: { id: 'a0000040', captionEnabled: true },
            content: [
              { type: 'caption', content: after ? [] : [{ type: 'text', text: 'Second caption' }] },
              {
                type: 'tableRow',
                attrs: { id: 'a0000041' },
                content: [cell('a0000042', paragraph('a0000043', 'No header row'))],
              },
            ],
          },
        ],
      },
    ],
  });
}

function positionOf(doc: Node, value: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(value)) at = pos + node.text.indexOf(value);
    return at < 0;
  });
  if (at < 0) throw new Error(`No text ${value}.`);
  return at;
}
const contentOf = (doc: Node) => {
  let found: { pos: number; node: Node } | null = null;
  doc.descendants((node, pos) => {
    if (node.type.name === 'page_content') found = { pos, node };
    return !found;
  });
  if (!found) throw new Error('No page content.');
  return found as { pos: number; node: Node };
};

// The other writer's change, as the replay of the flow gives it: the page's content replaced, each
// unit of text the two hold kept in place.
function sharedChange(before: Node, after: Node): Step {
  const { pos, node } = contentOf(before);
  const range = { from: pos + 1, to: pos + 1 + node.content.size, removed: node.content };
  const step = keptTextStep(node, range, new Slice(contentOf(after).node.content, 0, 0), true);
  if (!step) throw new Error('No step keeping the text.');
  return step;
}

// The writer's steps from `base`: typing in the cell's last paragraph, then Backspace on a
// selection from the first caption into the second, as the editing plugins make it.
function writerSteps(base: Node) {
  let state = EditorState.create({ doc: base, plugins: createDocumentEditing(documentSchema) });
  const steps: Step[] = [];
  const apply = (tr: Transaction) => {
    const { state: next, transactions } = state.applyTransaction(tr);
    for (const each of transactions) steps.push(...each.steps);
    state = next;
  };
  apply(state.tr.insertText('NEW ', positionOf(base, 'beside') + 2));
  const [from, to] = [positionOf(state.doc, 'Weekly') + 2, positionOf(state.doc, 'Second') + 2];
  apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
  const view: EditorView = new EditorView(null, {
    state,
    dispatchTransaction: (tr) => {
      apply(tr);
      view.updateState(state);
    },
  });
  const event = new KeyboardEvent('keydown', { key: 'Backspace', cancelable: true });
  if (!state.plugins.some((plugin) => plugin.props.handleKeyDown?.call(plugin, view, event)))
    throw new Error('No key handler.');
  view.destroy();
  return { steps, doc: state.doc };
}

function rebased(kept: string) {
  const base = file(null);
  const shared = sharedChange(base, file({ kept }));
  const local = writerSteps(base);
  const tr = new Transform(local.doc);
  const result = rebaseSteps(tr, { base, local: local.steps, shared: [shared] });
  return { text: tr.doc.textContent, lost: result?.lost };
}

describe('a table deleted while another writer’s deletion of its later rows waits', () => {
  it('DOCE-COLLAB-4.13 deletes the rest of the table’s text when its range now ends inside the table', () => {
    expect(rebased('')).toEqual({ text: 'TablesNo header row', lost: false });
  });

  it('DOCE-COLLAB-4.13 deletes the writer’s own typing put back after the range made again', () => {
    expect(rebased('A bra')).toEqual({ text: 'TablesNo header row', lost: false });
  });
});
