// @vitest-environment node
import { history } from 'prosemirror-history';
import { EditorState, type Transaction } from 'prosemirror-state';
import { expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode, type TemplateFile } from '../model/index.js';
import { anyLock, createEditLock } from './edit-lock.js';
import { lockedTemplateSections } from './template-sync.js';
import { undoCommand } from './undo-commands.js';

// A page holds about fifteen blocks: 24 pages and 40 pages, the scale lab's middle sizes.
const PAGES = { small: 24 * 15, large: 40 * 15 } as const;

const TEMPLATE: TemplateFile = {
  formatVersion: 1,
  id: 'budget',
  sections: [{ name: 'cover', editable: false }, { name: 'body' }],
};

const STRONG = (() => {
  const strong = schema.marks.strong;
  if (!strong) throw new Error('Missing strong.');
  return strong;
})();

const SENTENCE = 'A quiet river runs past the old mill where the village keeps its records. ';

function editorAt(blocks: number): EditorState {
  const content = Array.from({ length: blocks }, (_, index): StoredNode => ({
    type: 'paragraph',
    content: [{ type: 'text', text: `${String(index)} ${SENTENCE.repeat(3)}` }],
  }));
  const file = {
    formatVersion: 1 as const,
    sections: [
      {
        name: 'cover',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Cover' }] }],
      },
      { name: 'body', content },
    ],
  };
  const { doc } = readDocumentFile(file, schema);
  const isLocked = anyLock(lockedTemplateSections(() => TEMPLATE));
  return EditorState.create({ doc, plugins: [history(), createEditLock({ isLocked })] });
}

// Bold over the whole body, as the writer's Ctrl+A, Ctrl+B there, then its undo; the time of each.
function boldAndUndo(blocks: number): { bold: number; undo: number } {
  let state = editorAt(blocks);
  const body = state.doc.lastChild;
  if (!body) throw new Error('Missing body.');
  const from = state.doc.content.size - body.nodeSize + 1;
  const tr = state.tr.addMark(from, state.doc.content.size - 1, STRONG.create());
  let started = performance.now();
  const bolded = state.applyTransaction(tr).state;
  const bold = performance.now() - started;
  expect(bolded.doc.eq(state.doc)).toBe(false);
  state = bolded;
  started = performance.now();
  undoCommand(state, (undone: Transaction) => {
    state = state.apply(undone);
  });
  const undo = performance.now() - started;
  expect(state.doc.eq(editorAt(blocks).doc)).toBe(true);
  return { bold, undo };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

function timed(blocks: number) {
  const runs = Array.from({ length: 11 }, () => boldAndUndo(blocks));
  return {
    bold: median(runs.map((run) => run.bold)),
    undo: median(runs.map((run) => run.undo)),
  };
}

it('DOCE-EDITING-4.1 checks bold over a whole document and its undo in time that grows with its length', () => {
  boldAndUndo(PAGES.small);
  const small = timed(PAGES.small);
  const large = timed(PAGES.large);
  // The large document is 5/3 the small one: linear growth stays near 1.7; the check per position
  // grew quadratically and read 2.4 to 2.5 here.
  // Reported, so a failure says by how much.
  const ratios = { bold: large.bold / small.bold, undo: large.undo / small.undo, small, large };
  expect(ratios.bold, JSON.stringify(ratios)).toBeLessThan(2.2);
  expect(ratios.undo, JSON.stringify(ratios)).toBeLessThan(2.2);
});
