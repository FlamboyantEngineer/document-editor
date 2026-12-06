// A deletion from a heading into a quoted paragraph, made while another writer's new paragraph at
// the end of that quote waits (DOCE-COLLAB-4.13): the editor lifts the paragraph's rest into the
// heading and closes the quote, which would now take the other writer's paragraph with it.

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

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});

const file = (quoted: StoredNode[]): Node =>
  readFixture({
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          {
            type: 'heading',
            attrs: { id: 'a0000001', level: 1 },
            content: [{ type: 'text', text: 'Title text' }],
          },
          { type: 'blockquote', attrs: { id: 'a0000002' }, content: quoted },
        ],
      },
    ],
  });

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

// The writer's steps from `base`: Backspace on a selection from the heading into the quote's
// paragraph, as the editing plugins make it.
function writerSteps(base: Node) {
  let state = EditorState.create({ doc: base, plugins: createDocumentEditing(documentSchema) });
  const steps: Step[] = [];
  const apply = (tr: Transaction) => {
    const { state: next, transactions } = state.applyTransaction(tr);
    for (const each of transactions) steps.push(...each.steps);
    state = next;
  };
  const [from, to] = [positionOf(base, 'Title') + 2, positionOf(base, 'beta') + 2];
  state = state.apply(state.tr.setSelection(TextSelection.create(base, from, to)));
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

describe('a deletion into a quote whose end another writer added a paragraph to meanwhile', () => {
  it('DOCE-COLLAB-4.13 keeps the other writer’s paragraph, deleting only the text it deleted', () => {
    const base = file([paragraph('a0000003', 'alpha beta gamma')]);
    const after = file([paragraph('a0000003', 'alpha beta gamma'), paragraph('b0000001', 'NEW')]);
    const local = writerSteps(base);
    const tr = new Transform(local.doc);
    const rebased = rebaseSteps(tr, {
      base,
      local: local.steps,
      shared: [sharedChange(base, after)],
    });
    expect(rebased?.lost).toBe(false);
    expect(tr.doc.textBetween(0, tr.doc.content.size, '/')).toBe('Ti/ta gamma/NEW');
  });
});
