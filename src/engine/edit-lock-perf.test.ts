// @vitest-environment node
import { history } from 'prosemirror-history';
import { EditorState, type Transaction } from 'prosemirror-state';
import { expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode, type TemplateFile } from '../model/index.js';
import { anyLock, createEditLock, touchesLock } from './edit-lock.js';
import { captureTransaction } from './table-parts.js';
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

// The template's locked sections, as the editing installs them.
const LOCK = anyLock(lockedTemplateSections(() => TEMPLATE));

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
  return EditorState.create({ doc, plugins: [history(), createEditLock({ isLocked: LOCK })] });
}

// The writer's bold over the whole body, as Ctrl+A, Ctrl+B there, and the undo the history then
// offers: the two changes whose lock checks are timed.
function boldAndUndo(blocks: number): { bold: Transaction; undo: Transaction } {
  const state = editorAt(blocks);
  const body = state.doc.lastChild;
  if (!body) throw new Error('Missing body.');
  const from = state.doc.content.size - body.nodeSize + 1;
  const bold = state.tr.addMark(from, state.doc.content.size - 1, STRONG.create());
  const undo = captureTransaction(undoCommand, state.apply(bold));
  if (!undo) throw new Error('Missing undo.');
  return { bold, undo };
}

// The time to check a change against the lock once, from as many checks as fill 20 ms: one takes a
// fraction of a millisecond, too short to time alone. ProseMirror's own steps copy the body's
// blocks for each block they change, which grows faster than the length, so the check is timed
// apart from applying the change.
function checking(tr: Transaction): number {
  const started = performance.now();
  let runs = 0;
  let elapsed = 0;
  while (elapsed < 20) {
    if (touchesLock(tr, LOCK)) throw new Error('The body is not locked.');
    runs += 1;
    elapsed = performance.now() - started;
  }
  return elapsed / runs;
}

it('DOCE-EDITING-4.1 checks bold over a whole document and its undo in time that grows with its length', () => {
  const small = { ...boldAndUndo(PAGES.small), times: { bold: Infinity, undo: Infinity } };
  const large = { ...boldAndUndo(PAGES.large), times: { bold: Infinity, undo: Infinity } };
  // Each size's fastest of several runs, the sizes taken in turn, so a pause or a slower stretch of
  // the runner does not land on one size alone.
  for (let sample = 0; sample < 8; sample += 1) {
    for (const size of [small, large]) {
      size.times.bold = Math.min(size.times.bold, checking(size.bold));
      size.times.undo = Math.min(size.times.undo, checking(size.undo));
    }
  }
  // The large document is 5/3 the small one: linear growth stays near 1.7; the check per position
  // grew quadratically. Reported, so a failure says by how much.
  const ratios = {
    bold: large.times.bold / small.times.bold,
    undo: large.times.undo / small.times.undo,
    small: small.times,
    large: large.times,
  };
  expect(ratios.bold, JSON.stringify(ratios)).toBeLessThan(2.2);
  expect(ratios.undo, JSON.stringify(ratios)).toBeLessThan(2.2);
});
