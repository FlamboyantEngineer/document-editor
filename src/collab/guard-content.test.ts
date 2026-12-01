import { EditorState } from 'prosemirror-state';
import { expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { createElementIds } from '../engine/element-ids.js';
import { insertedBlock, markBlocksInserted } from '../engine/suggested-blocks.js';
import { decideSuggestions } from '../engine/suggestion-decisions.js';
import { suggestTransaction } from '../engine/suggestions.js';
import type { DocumentFile } from '../model/index.js';
import { checkDocumentChange } from './guard-content.js';

const file: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [{ type: 'text', text: 'Original text' }],
        },
      ],
    },
  ],
};
const permissions = { edit: false, suggest: true, comment: true, decide: false };

it.each(['insert', 'delete', 'format', 'split'] as const)(
  'DOCE-COLLAB-7.2 accepts a valid own %s proposal and its undo',
  (kind) => {
    const state = EditorState.create({ doc: readFixture(file) });
    let start = 0;
    state.doc.descendants((node, pos) => {
      if (node.isText) start = pos;
    });
    const input = state.tr;
    if (kind === 'insert') input.insertText('New ', start);
    if (kind === 'delete') input.delete(start, start + 3);
    if (kind === 'format') {
      const bold = state.schema.marks.strong;
      if (!bold) throw new Error('Missing mark.');
      input.addMark(start, start + 3, bold.create());
    }
    if (kind === 'split') input.split(start + 3);
    const proposal = suggestTransaction(input, state, {
      author: 'writer',
      newId: () => 'b0000001',
    });
    if (!proposal) throw new Error('Unsupported proposal.');
    expect(
      checkDocumentChange({ before: state.doc, after: proposal.doc, actor: 'writer', permissions }),
    ).toBe(true);
    expect(
      checkDocumentChange({ before: proposal.doc, after: state.doc, actor: 'writer', permissions }),
    ).toBe(true);
    const accepted = EditorState.create({ doc: proposal.doc }).tr;
    decideSuggestions(accepted, 'accept');
    expect(
      checkDocumentChange({
        before: proposal.doc,
        after: accepted.doc,
        actor: 'writer',
        permissions,
      }),
    ).toBe(false);
    expect(
      checkDocumentChange({
        before: proposal.doc,
        after: accepted.doc,
        actor: 'writer',
        permissions: { ...permissions, decide: true },
      }),
    ).toBe(true);
  },
);

it('DOCE-COLLAB-7.2 refuses direct formatting hidden beside an authorized decision', () => {
  const state = EditorState.create({ doc: readFixture(file) });
  let start = 0;
  state.doc.descendants((node, pos) => {
    if (node.isText) start = pos;
  });
  const proposal = suggestTransaction(state.tr.insertText('New ', start), state, {
    author: 'other',
    newId: () => 'b0000001',
  });
  if (!proposal) throw new Error('Unsupported proposal.');
  const tr = EditorState.create({ doc: proposal.doc }).tr;
  decideSuggestions(tr, 'accept');
  const bold = state.schema.marks.strong;
  if (!bold) throw new Error('Missing mark.');
  tr.addMark(start, start + 4, bold.create());
  expect(
    checkDocumentChange({
      before: proposal.doc,
      after: tr.doc,
      actor: 'writer',
      permissions: { ...permissions, suggest: false, decide: true },
    }),
  ).toBe(false);
});

it('DOCE-COLLAB-7.2 refuses relocating another author pending proposal', () => {
  const state = EditorState.create({ doc: readFixture(file) });
  let start = 0;
  state.doc.descendants((node, pos) => {
    if (node.isText) start = pos;
  });
  const insertion = state.schema.marks.insertion;
  if (!insertion) throw new Error('Missing insertion.');
  const mark = insertion.create({ dataId: 'b0000001', dataAuthor: 'other' });
  const before = state.tr.insertText('X', start).addMark(start, start + 1, mark).doc;
  const after = state.tr.insertText('X', start + 1).addMark(start + 1, start + 2, mark).doc;
  expect(checkDocumentChange({ before, after, actor: 'writer', permissions })).toBe(false);
});

it('DOCE-COLLAB-7.2 accepts authoring around another pending proposal without comparing absolute offsets', () => {
  const initial = EditorState.create({ doc: readFixture(file) });
  let start = 0;
  initial.doc.descendants((node, pos) => {
    if (node.isText) start = pos;
  });
  const insertion = initial.schema.marks.insertion;
  if (!insertion) throw new Error('Missing insertion.');
  const foreign = initial.tr
    .insertText('X', start)
    .addMark(start, start + 1, insertion.create({ dataId: 'b0000001', dataAuthor: 'other' })).doc;
  const state = EditorState.create({ doc: foreign });
  for (const at of [start, start + 2]) {
    const suggestion = suggestTransaction(state.tr.insertText('Own ', at), state, {
      author: 'writer',
      newId: () => 'c0000001',
    });
    if (!suggestion) throw new Error('Unsupported proposal.');
    expect(
      checkDocumentChange({ before: foreign, after: suggestion.doc, actor: 'writer', permissions }),
    ).toBe(true);
  }
  const prefix = state.tr.insertText('Prefix ', start).doc;
  expect(
    checkDocumentChange({
      before: foreign,
      after: prefix,
      actor: 'writer',
      permissions: { ...permissions, edit: true },
    }),
  ).toBe(true);
});

it('DOCE-COLLAB-7.2 refuses a suggested split that takes another writer’s pending suggestion into its halves', () => {
  const initial = EditorState.create({ doc: readFixture(file) });
  let start = 0;
  initial.doc.descendants((node, pos) => {
    if (node.isText) start = pos;
  });
  const { insertion, deletion } = initial.schema.marks;
  if (!insertion || !deletion) throw new Error('Missing suggestion marks.');
  const before = initial.tr
    .insertText('X', start)
    .addMark(start, start + 1, insertion.create({ dataId: 'b0000001', dataAuthor: 'other' })).doc;
  // The split as an editor that copies the paragraph's text into its halves sends it.
  const tr = EditorState.create({ doc: before }).tr;
  const suggesting = { tr, insertion, deletion, author: 'writer', newId: () => 'c0000001' };
  const block = before.resolve(start).parent;
  const [from, end] = [start - 1, start - 1 + block.nodeSize];
  tr.setNodeMarkup(from, null, {
    ...block.attrs,
    suggestionSplitKind: 'deletion',
    suggestionSplitId: 'c0000001',
  });
  tr.addMark(start, end - 1, deletion.create({ dataId: 'c0000001', dataAuthor: 'writer' }));
  const halves = [block.content.cut(0, 4), block.content.cut(4)].map((content) =>
    insertedBlock(suggesting, block, { id: 'c0000001', content }),
  );
  tr.insert(end, halves);
  markBlocksInserted(suggesting, [end, tr.doc.content.size], 'c0000001');
  expect(checkDocumentChange({ before, after: tr.doc, actor: 'writer', permissions })).toBe(false);
  expect(
    checkDocumentChange({
      before,
      after: tr.doc,
      actor: 'writer',
      permissions: { ...permissions, edit: true },
    }),
  ).toBe(true);
});

it('DOCE-COLLAB-7.2 accepts a suggested split that copies another writer’s pending suggestion into its halves, and refuses a forged copy', () => {
  const initial = EditorState.create({ doc: readFixture(file) });
  let start = 0;
  initial.doc.descendants((node, pos) => {
    if (node.isText) start = pos;
  });
  const { insertion } = initial.schema.marks;
  if (!insertion) throw new Error('Missing insertion.');
  const foreign = insertion.create({ dataId: 'b0000001', dataAuthor: 'other' });
  const before = initial.tr.insertText('X', start).addMark(start, start + 1, foreign).doc;
  const state = EditorState.create({ doc: before });
  const split = suggestTransaction(state.tr.split(start + 4), state, {
    author: 'writer',
    newId: () => 'c0000001',
  });
  if (!split) throw new Error('Unsupported proposal.');
  const check = (from: typeof before, to: typeof before, more = {}) =>
    checkDocumentChange({
      before: from,
      after: to,
      actor: 'writer',
      permissions: { ...permissions, ...more },
    });
  expect(check(before, split.doc)).toBe(true);
  expect(check(split.doc, before)).toBe(true);
  const accepted = EditorState.create({ doc: split.doc }).tr;
  decideSuggestions(accepted, 'accept', { ids: new Set(['c0000001']) });
  expect(check(split.doc, accepted.doc, { decide: true })).toBe(true);
  // The same split with the other writer's insertion grown in a half, under their name.
  const forged = EditorState.create({ doc: split.doc }).tr;
  let half = -1;
  split.doc.descendants((node, pos) => {
    if (half < 0 && node.attrs.suggestionSplitKind === 'insertion') half = pos + 1;
    return node.isBlock && !node.isTextblock;
  });
  forged.insertText('Y', half).addMark(half, half + 1, foreign);
  expect(check(before, forged.doc)).toBe(false);
});

it('DOCE-COLLAB-7.2 accepts a suggested split in an editor that copies an assistant’s pending insertion, writer marks and all', () => {
  const { contributor, insertion } = initialSchema();
  const generated = [
    contributor.create({ dataAuthor: 'assistant', dataAiSession: 's1' }),
    insertion.create({ dataId: 'b0000001', dataAuthor: 'assistant' }),
  ];
  const initial = EditorState.create({ doc: readFixture(file) });
  let start = 0;
  initial.doc.descendants((node, pos) => {
    if (node.isText) start = pos;
  });
  const end = start + 'Original text'.length;
  const before = initial.tr.insert(end, initial.schema.text(' now', generated)).doc;
  // The writer's editor, whose plugins mark the text the writer's changes insert as theirs.
  const state = EditorState.create({
    doc: before,
    plugins: [createElementIds({ author: () => 'writer' })],
  });
  const split = suggestTransaction(state.tr.split(start + 4), state, {
    author: 'writer',
    newId: () => 'c0000001',
  });
  if (!split) throw new Error('Unsupported proposal.');
  const after = state.applyTransaction(split).state.doc;
  expect(checkDocumentChange({ before, after, actor: 'writer', permissions })).toBe(true);
});

it('DOCE-COLLAB-7.2 reads a struck block’s writer from the split’s own deletion, not another writer’s before it', () => {
  const initial = EditorState.create({ doc: readFixture(file) });
  let start = 0;
  initial.doc.descendants((node, pos) => {
    if (node.isText) start = pos;
  });
  const { deletion } = initial.schema.marks;
  if (!deletion) throw new Error('Missing deletion.');
  const foreign = deletion.create({ dataId: 'b0000001', dataAuthor: 'other' });
  const before = initial.tr.addMark(start, start + 'Original '.length, foreign).doc;
  const state = EditorState.create({ doc: before });
  const split = suggestTransaction(state.tr.split(start + 'Original te'.length), state, {
    author: 'writer',
    newId: () => 'c0000001',
  });
  if (!split) throw new Error('Unsupported proposal.');
  expect(checkDocumentChange({ before, after: split.doc, actor: 'writer', permissions })).toBe(
    true,
  );
});

function initialSchema() {
  const { contributor, insertion } = EditorState.create({ doc: readFixture(file) }).schema.marks;
  if (!contributor || !insertion) throw new Error('Missing marks.');
  return { contributor, insertion };
}
