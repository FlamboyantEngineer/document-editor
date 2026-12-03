import { Fragment, type Node, Slice } from 'prosemirror-model';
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

it('DOCE-COLLAB-7.2 accepts a suggested split beside another writer’s pending suggestion, and refuses growing theirs in its name', () => {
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
  // The same split with the other writer's insertion grown after the break, under their name.
  const forged = EditorState.create({ doc: split.doc }).tr;
  let half = -1;
  split.doc.descendants((node, pos) => {
    if (half < 0 && node.attrs.suggestionBreak) half = pos + 1;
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

// A paragraph holding an assistant's pending insertion that a writer's suggested split carries into
// its halves, as the writer's editor makes it, and the room's check of each later step.
function carriedSplit() {
  const { contributor, insertion } = initialSchema();
  const initial = EditorState.create({ doc: readFixture(file) });
  let start = 0;
  initial.doc.descendants((node, pos) => {
    if (node.isText) start = pos;
  });
  const generated = [
    contributor.create({ dataAuthor: 'assistant', dataAiSession: 's1' }),
    insertion.create({ dataId: 'b0000001', dataAuthor: 'assistant' }),
  ];
  const end = start + 'Original text'.length;
  const before = initial.tr.insert(end, initial.schema.text(' now', generated)).doc;
  const state = EditorState.create({
    doc: before,
    plugins: [createElementIds({ author: () => 'writer' })],
  });
  const split = suggestTransaction(state.tr.split(start + 4), state, {
    author: 'writer',
    newId: () => 'c0000001',
  });
  if (!split) throw new Error('Unsupported proposal.');
  return state.applyTransaction(split).state.doc;
}

const everyRight = { edit: true, suggest: true, comment: true, decide: true };

// Decides one suggestion in `actor`'s editor, and whether the room's guard lets it through.
function decideInRoom(
  doc: Node,
  {
    id,
    how,
    actor,
    rights,
  }: { id: string; how: 'accept' | 'reject'; actor: string; rights: typeof permissions },
) {
  const state = EditorState.create({ doc, plugins: [createElementIds({ author: () => actor })] });
  const tr = state.tr;
  decideSuggestions(tr, how, { ids: new Set([id]), decider: actor });
  const after = state.applyTransaction(tr).state.doc;
  return {
    after,
    allowed: checkDocumentChange({ before: doc, after, actor, permissions: rights }),
  };
}

const blocksOf = (doc: Node) => doc.textBetween(0, doc.content.size, '|');

it.each([
  ['accept', 'accept'],
  ['accept', 'reject'],
  ['reject', 'accept'],
  ['reject', 'reject'],
] as const)(
  'DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.4 lets a decider take a split (%s) and the suggestion it carries (%s) in either order',
  (split, carried) => {
    const steps = [
      { id: 'c0000001', how: split },
      { id: 'b0000001', how: carried },
    ];
    const ends = [steps, [...steps].reverse()].map((order) => {
      let doc = carriedSplit();
      for (const step of order) {
        const decided = decideInRoom(doc, { ...step, actor: 'decider', rights: everyRight });
        expect(decided.allowed).toBe(true);
        doc = decided.after;
      }
      return doc;
    });
    const text = `${split === 'accept' ? 'Orig|inal text' : 'Original text'}${carried === 'accept' ? ' now' : ''}`;
    expect(ends.map(blocksOf)).toEqual([text, text]);
  },
);

it('DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.4 lets a suggester withdraw their own suggestion a pending split carries', () => {
  const doc = carriedSplit();
  const withdrawn = decideInRoom(doc, {
    id: 'b0000001',
    how: 'reject',
    actor: 'assistant',
    rights: { ...permissions, decide: false },
  });
  expect(withdrawn.allowed).toBe(true);
  // Accepting it is still a decision the suggester may not take.
  const accepted = decideInRoom(doc, {
    id: 'b0000001',
    how: 'accept',
    actor: 'assistant',
    rights: { ...permissions, decide: false },
  });
  expect(accepted.allowed).toBe(false);
});

it('DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.12 accepts suggested pasted paragraphs beside another writer’s pending suggestion, and refuses a paste that drops it', () => {
  const initial = EditorState.create({ doc: readFixture(file) });
  let start = 0;
  initial.doc.descendants((node, pos) => {
    if (node.isText) start = pos;
  });
  const { insertion } = initial.schema.marks;
  const { paragraph } = initial.schema.nodes;
  if (!insertion || !paragraph) throw new Error('Missing schema parts.');
  const foreign = insertion.create({ dataId: 'b0000001', dataAuthor: 'other' });
  const before = initial.tr.insertText('X', start).addMark(start, start + 1, foreign).doc;
  const state = EditorState.create({ doc: before });
  const pasted = (from: number, to = from) =>
    suggestTransaction(
      state.tr.replace(
        from,
        to,
        new Slice(
          Fragment.from(
            ['one', 'two'].map((value) => paragraph.create(null, initial.schema.text(value))),
          ),
          1,
          1,
        ),
      ),
      state,
      { author: 'writer', newId: () => 'c0000001' },
    );
  const check = (after: typeof before) =>
    checkDocumentChange({ before, after, actor: 'writer', permissions });
  const kept = pasted(start + 'XOriginal'.length);
  if (!kept) throw new Error('Unsupported proposal.');
  expect(check(kept.doc)).toBe(true);
  // The paste moves the text after it, the other writer's insertion left where it is, once.
  let inserted = 0;
  kept.doc.descendants((node) => {
    if (node.isText && node.marks.some((mark) => mark.attrs.dataId === 'b0000001')) inserted += 1;
    return true;
  });
  expect(inserted).toBe(1);
  // A paste that also leaves out the other writer's insertion would decide it with the paste.
  expect(check(EditorState.create({ doc: kept.doc }).tr.delete(start, start + 1).doc)).toBe(false);
});

it.each([
  ['may only suggest', false],
  ['may edit', true],
])(
  'DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.4 lets a writer who %s suggest a split beside another writer’s pending insertion',
  (_label, edit) => {
    const initial = EditorState.create({ doc: readFixture(file) });
    let start = 0;
    initial.doc.descendants((node, pos) => {
      if (node.isText) start = pos;
    });
    const typed = initial.tr.insertText(' now', start + 'Original text'.length);
    const inserted = suggestTransaction(typed, initial, {
      author: 'other',
      newId: () => 'b0000001',
    });
    if (!inserted) throw new Error('Unsupported proposal.');
    const before = initial.apply(inserted).doc;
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
    const permissions = { edit, suggest: true, comment: true, decide: false };
    expect(checkDocumentChange({ before, after, actor: 'writer', permissions })).toBe(true);
  },
);

it('DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.12 accepts paragraphs pasted beside an assistant’s pending insertion, its writer kept on the copy', () => {
  const initial = EditorState.create({ doc: readFixture(file) });
  let start = 0;
  initial.doc.descendants((node, pos) => {
    if (node.isText) start = pos;
  });
  const { insertion, contributor } = initial.schema.marks;
  const { paragraph } = initial.schema.nodes;
  if (!insertion || !contributor || !paragraph) throw new Error('Missing schema parts.');
  const end = start + 'Original text'.length;
  const written = initial.tr
    .insertText(' with their time', end)
    .addMark(end, end + 16, contributor.create({ dataAuthor: 'assistant', dataAiSession: 's1' }))
    .addMark(end, end + 16, insertion.create({ dataId: 'b0000001', dataAuthor: 'assistant' }));
  const before = written.doc;
  // The writer's editor, whose plugins mark what the writer inserts as theirs.
  const state = EditorState.create({
    doc: before,
    plugins: [createElementIds({ author: () => 'writer' })],
  });
  const lines = ['one', 'two'].map((value) => paragraph.create(null, initial.schema.text(value)));
  const paste = state.tr.replace(start + 3, start + 3, new Slice(Fragment.from(lines), 1, 1));
  const suggested = suggestTransaction(paste, state, {
    author: 'writer',
    newId: () => 'c0000001',
  });
  if (!suggested) throw new Error('Unsupported proposal.');
  const after = state.applyTransaction(suggested).state.doc;
  expect(checkDocumentChange({ before, after, actor: 'writer', permissions })).toBe(true);
});
