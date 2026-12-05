import { setBlockType, toggleMark } from 'prosemirror-commands';
import type { Mark, Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema, parseMarkup } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import {
  createDocumentSchema,
  type IdentityAttribute,
  readDocumentFile,
  type StoredNode,
  writeDocumentFile,
} from '../model/index.js';
import { setTextblockType } from './block-type.js';
import {
  decideSuggestions,
  listSuggestions,
  rejectAllSuggestions,
} from './suggestion-decisions.js';
import { suggestionRefusalReason } from './suggestion-refusal.js';
import { suggestTransaction } from './suggestions.js';
import { markSystemChange } from './transaction-kind.js';

const { strong } = documentSchema.marks;
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;
const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

function positionOf(doc: Node, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  return found;
}

function selectText(state: EditorState, value: string): EditorState {
  const from = positionOf(state.doc, value);
  const selection = TextSelection.create(state.doc, from, from + value.length);
  return state.apply(state.tr.setSelection(selection));
}

let ids = 0;
function suggest(state: EditorState, command: Command, author = 'writer'): EditorState {
  let next = state;
  command(state, (tr) => {
    const out = suggestTransaction(tr, state, { author, newId: () => `s${(ids += 1)}` });
    if (!out) throw new Error('refused');
    next = state.apply(out);
  });
  return next;
}

function apply(state: EditorState, command: Command): EditorState {
  let next = state;
  command(state, (tr) => {
    next = state.apply(tr);
  });
  return next;
}

// Each text run with its marks' names, the format change's own as `format`.
function runs(doc: Node): string[] {
  const out: string[] = [];
  doc.descendants((node) => {
    if (!node.isText) return true;
    const names = node.marks.map((mark) =>
      mark.type.name === 'format_change' ? 'format' : mark.type.name,
    );
    out.push(names.length ? `${node.text}<${names.join(',')}>` : (node.text ?? ''));
    return false;
  });
  return out;
}

const decided = (state: EditorState, decision: 'accept' | 'reject') => {
  const tr = state.tr;
  decideSuggestions(tr, decision);
  return tr.doc;
};
const start = () => EditorState.create({ doc: read(paragraph('Alpha blue gamma')) });

const block = (doc: Node) => doc.nodeAt(positionOf(doc, 'Alpha') - 1);

describe('tracked formatting', () => {
  it('DOCE-SUGGESTIONS-4.1 suggests bolding text, accepted or rejected like text', () => {
    const bold = suggest(selectText(start(), 'blue'), toggleMark(expectPresent(strong)));
    expect(runs(bold.doc)).toEqual(['Alpha ', 'blue<strong,format>', ' gamma']);
    expect(listSuggestions(bold.doc)).toEqual([
      expect.objectContaining({ author: 'writer', formatted: true, inserted: '', deleted: '' }),
    ]);
    expect(runs(decided(bold, 'accept'))).toEqual(['Alpha ', 'blue<strong>', ' gamma']);
    expect(runs(decided(bold, 'reject'))).toEqual(['Alpha blue gamma']);
  });

  it('DOCE-SUGGESTIONS-4.1 drops the suggestion when the formatting is changed back', () => {
    const bold = suggest(selectText(start(), 'blue'), toggleMark(expectPresent(strong)));
    const back = suggest(selectText(bold, 'blue'), toggleMark(expectPresent(strong)));
    expect(runs(back.doc)).toEqual(['Alpha blue gamma']);
    expect(listSuggestions(back.doc)).toEqual([]);
  });

  it('DOCE-SUGGESTIONS-4.1 restores what was there when unbolding is rejected', () => {
    const doc = read({
      type: 'paragraph',
      content: [{ type: 'text', text: 'Bold', marks: [{ type: 'bold' }] }],
    });
    const plain = suggest(
      selectText(EditorState.create({ doc }), 'Bold'),
      toggleMark(expectPresent(strong)),
    );
    expect(runs(plain.doc)).toEqual(['Bold<format>']);
    expect(runs(apply(plain, rejectAllSuggestions).doc)).toEqual(['Bold<strong>']);
  });

  it('DOCE-SUGGESTIONS-4.2 suggests a block type change, restored when rejected', () => {
    const heading = documentSchema.nodes.heading;
    const changed = suggest(
      selectText(start(), 'blue'),
      setBlockType(expectPresent(heading), { level: 2 }),
    );
    expect(block(changed.doc)?.type.name).toBe('heading');
    expect(block(changed.doc)?.attrs.suggestionFormat).toEqual(
      expect.objectContaining({ author: 'writer', type: 'paragraph' }),
    );
    expect(listSuggestions(changed.doc)).toEqual([expect.objectContaining({ formatted: true })]);
    const accepted = decided(changed, 'accept');
    expect(block(accepted)?.type.name).toBe('heading');
    expect(block(accepted)?.attrs.suggestionFormat).toBeNull();
    const rejected = decided(changed, 'reject');
    expect(block(rejected)?.type.name).toBe('paragraph');
    expect(block(rejected)?.attrs.suggestionFormat).toBeNull();
  });

  it('DOCE-SUGGESTIONS-4.4 stores format changes by their stored names and reads them back', () => {
    const heading = documentSchema.nodes.heading;
    const bold = suggest(selectText(start(), 'blue'), toggleMark(expectPresent(strong)));
    const changed = suggest(
      selectText(bold, 'Alpha'),
      setBlockType(expectPresent(heading), { level: 2 }),
    );
    const file = writeDocumentFile(changed.doc);
    const [stored] = file.sections[0]?.content ?? [];
    expect(stored?.attrs?.suggestionFormat).toEqual(
      expect.objectContaining({ type: 'paragraph', attrs: {} }),
    );
    expect(readDocumentFile(file, documentSchema).doc.eq(changed.doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-4.2 suggests an attribute change, restored when rejected', () => {
    const state = start();
    const pos = positionOf(state.doc, 'Alpha') - 1;
    const level: Command = (current, dispatch) => {
      dispatch?.(current.tr.setNodeAttribute(pos, 'paragraphLevel', 3));
      return true;
    };
    const changed = suggest(state, level);
    expect(changed.doc.nodeAt(pos)?.attrs.paragraphLevel).toBe(3);
    expect(decided(changed, 'reject').nodeAt(pos)?.attrs.paragraphLevel).toBe(1);
  });

  it('DOCE-SUGGESTIONS-4.2 DOCE-SUGGESTIONS-1.5 refuses a formatting change on a block that cannot be suggested', () => {
    const code = EditorState.create({
      doc: read({ type: 'codeBlock', content: [{ type: 'text', text: 'let one = 1' }] }),
    });
    const pos = positionOf(code.doc, 'let one') - 1;
    const refused = (step: (state: EditorState) => Transaction) =>
      suggestTransaction(step(code), code, { author: 'writer' });
    expect(refused((state) => state.tr.setNodeAttribute(pos, 'language', 'typescript'))).toBeNull();
    expect(
      refused((state) => state.tr.setNodeMarkup(pos, null, { language: 'typescript' })),
    ).toBeNull();
    const identity = refused((state) => state.tr.setNodeAttribute(pos, 'dataId', 'c0de0001'));
    expect(identity?.doc.nodeAt(pos)?.attrs.dataId).toBe('c0de0001');
  });

  it('DOCE-SUGGESTIONS-4.2 keeps a host’s identity attribute out of the record, so rejecting leaves it as set since', () => {
    const reviewState: IdentityAttribute = {
      name: 'reviewState',
      dom: 'data-review-state',
      scope: ['paragraph', 'heading'],
      onCopy: 'clear',
    };
    const schema = createDocumentSchema({ schema: { identityAttributes: [reviewState] } });
    const doc = parseMarkup('<p data-id="aaaa0001" data-review-state="draft">Alpha</p>', schema);
    const heading = schema.nodes.heading;
    if (!heading) throw new Error('No heading');
    const pos = positionOf(doc, 'Alpha') - 1;
    const changed = suggest(
      selectText(EditorState.create({ doc }), 'Alpha'),
      setTextblockType(heading, { level: 2 }),
    );
    expect(changed.doc.nodeAt(pos)?.attrs.suggestionFormat).toEqual(
      expect.objectContaining({ type: 'paragraph', attrs: {} }),
    );
    // The host moves the element on, outside the history.
    const reviewed = changed.apply(
      changed.tr.setNodeAttribute(pos, 'reviewState', 'review').setMeta('addToHistory', false),
    );
    const rejected = decided(reviewed, 'reject').nodeAt(pos);
    expect(rejected?.type.name).toBe('paragraph');
    expect(rejected?.attrs.reviewState).toBe('review');
  });

  it('DOCE-SUGGESTIONS-4.3 leaves formatting of the writer’s own insertion and system changes alone', () => {
    const initial = start();
    const end = positionOf(initial.doc, 'gamma') + 5;
    const typed = suggest(
      initial.apply(initial.tr.setSelection(TextSelection.create(initial.doc, end))),
      (state, dispatch) => {
        dispatch?.(state.tr.insertText('!'));
        return true;
      },
    );
    const own = suggest(selectText(typed, '!'), toggleMark(expectPresent(strong)));
    expect(runs(own.doc)).toEqual(['Alpha blue gamma', '!<strong,insertion>']);
    const state = selectText(start(), 'blue');
    const system = markSystemChange(
      state.tr.addMark(state.selection.from, state.selection.to, documentSchema.mark('strong')),
    );
    expect(suggestTransaction(system, state, { author: 'writer' })).toBe(system);
  });

  it('DOCE-SUGGESTIONS-4.3 reports a format change inside a rejected insertion as decided', () => {
    const initial = start();
    const end = positionOf(initial.doc, 'gamma') + 5;
    const typed = suggest(
      initial.apply(initial.tr.setSelection(TextSelection.create(initial.doc, end))),
      (state, dispatch) => {
        dispatch?.(state.tr.insertText(' delta'));
        return true;
      },
    );
    const bolded = suggest(
      selectText(typed, 'delta'),
      toggleMark(expectPresent(strong)),
      'reviewer',
    );
    const [insertion, format] = listSuggestions(bolded.doc);
    expect(format).toEqual(expect.objectContaining({ author: 'reviewer', formatted: true }));
    const tr = bolded.tr;
    const report = decideSuggestions(tr, 'reject', { ids: new Set([insertion?.id ?? '']) });
    expect(report?.dependents).toEqual([
      { suggestion: expect.objectContaining({ id: format?.id }), dependsOn: insertion?.id },
    ]);
  });
});

const decide = (state: EditorState, decision: 'accept' | 'reject', author: string) => {
  const tr = state.tr;
  const ids = listSuggestions(state.doc)
    .filter((each) => each.author === author)
    .map((each) => each.id);
  decideSuggestions(tr, decision, { ids: new Set(ids) });
  return tr.doc;
};

// The reason suggest mode refuses a command's change by a writer, or null when it records it.
function refusal(state: EditorState, command: Command, author: string) {
  let reason: string | null = 'not dispatched';
  command(state, (tr) => {
    reason = suggestTransaction(tr, state, { author })
      ? null
      : suggestionRefusalReason(tr, { author });
  });
  return reason;
}

const formatChanges = (doc: Node) => {
  const out: Mark[] = [];
  doc.descendants((node) => {
    out.push(...node.marks.filter((mark) => mark.type.name === 'format_change'));
  });
  return out;
};

// Each run's format changes, by writer and the types they change.
const records = (doc: Node) => {
  const out: string[] = [];
  doc.descendants((node) => {
    if (!node.isText) return true;
    const changes = node.marks.filter((mark) => mark.type.name === 'format_change');
    if (changes.length)
      out.push(
        `${node.text}: ${changes.map((mark) => `${String(mark.attrs.dataAuthor)}${JSON.stringify(mark.attrs.changed)}`).join(' ')}`,
      );
    return false;
  });
  return out;
};

// Grace's suggested bold on "blue".
const graceBold = () =>
  suggest(
    selectText(EditorState.create({ doc: read(paragraph('Alpha blue gamma')) }), 'blue'),
    toggleMark(expectPresent(strong)),
    'grace',
  );

describe("two writers' formatting", () => {
  const { em } = documentSchema.marks;

  it('DOCE-SUGGESTIONS-4.6 records italic over another writer’s suggested bold beside it, each decided by itself', () => {
    const both = suggest(selectText(graceBold(), 'blue'), toggleMark(expectPresent(em)), 'ada');
    expect(runs(both.doc)).toEqual(['Alpha ', 'blue<em,strong,format,format>', ' gamma']);
    expect(records(both.doc)).toEqual(['blue: grace["strong"] ada["em"]']);
    expect(listSuggestions(both.doc).map((each) => [each.author, each.formatted])).toEqual([
      ['grace', true],
      ['ada', true],
    ]);
    expect(runs(decide(both, 'reject', 'grace'))).toEqual(['Alpha ', 'blue<em,format>', ' gamma']);
    expect(runs(decide(both, 'accept', 'grace'))).toEqual([
      'Alpha ',
      'blue<em,strong,format>',
      ' gamma',
    ]);
    expect(runs(decide(both, 'reject', 'ada'))).toEqual([
      'Alpha ',
      'blue<strong,format>',
      ' gamma',
    ]);
    expect(records(decide(both, 'reject', 'ada'))).toEqual(['blue: grace["strong"]']);
    expect(runs(decide(both, 'accept', 'ada'))).toEqual([
      'Alpha ',
      'blue<em,strong,format>',
      ' gamma',
    ]);
    expect(runs(decided(both, 'reject'))).toEqual(['Alpha blue gamma']);
  });

  it('DOCE-SUGGESTIONS-4.6 keeps another writer’s record whole when a change covers part of it', () => {
    const state = graceBold();
    const from = positionOf(state.doc, 'blue') + 2;
    const half = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, from, from + 6)),
    );
    const both = suggest(half, toggleMark(expectPresent(em)), 'ada');
    expect(records(both.doc)).toEqual([
      'bl: grace["strong"]',
      'ue: grace["strong"] ada["em"]',
      ' gam: ada["em"]',
    ]);
    expect(runs(decide(both, 'reject', 'ada'))).toEqual([
      'Alpha ',
      'blue<strong,format>',
      ' gamma',
    ]);
    expect(records(decide(both, 'reject', 'grace'))).toEqual(['ue: ada["em"]', ' gam: ada["em"]']);
    expect(runs(decided(both, 'reject'))).toEqual(['Alpha blue gamma']);
  });

  it('DOCE-SUGGESTIONS-4.6 records unbolding another writer’s suggested bold over it, each decided by itself', () => {
    const over = suggest(selectText(graceBold(), 'blue'), toggleMark(expectPresent(strong)), 'ada');
    expect(runs(over.doc)).toEqual(['Alpha ', 'blue<format,format>', ' gamma']);
    expect(records(over.doc)).toEqual(['blue: grace["strong"] ada["strong"]']);
    const ada = formatChanges(over.doc).find((mark) => mark.attrs.dataAuthor === 'ada');
    expect(ada?.attrs.over).toEqual([
      formatChanges(over.doc).find((mark) => mark.attrs.dataAuthor === 'grace')?.attrs.dataId,
    ]);
    // Rejecting the unbolding brings Grace's bold back; accepting it settles bold as gone.
    expect(runs(decide(over, 'reject', 'ada'))).toEqual([
      'Alpha ',
      'blue<strong,format>',
      ' gamma',
    ]);
    expect(records(decide(over, 'reject', 'ada'))).toEqual(['blue: grace["strong"]']);
    expect(runs(decide(over, 'accept', 'ada'))).toEqual(['Alpha blue gamma']);
    // Rejecting Grace's bold leaves nothing to unbold; accepting it leaves Ada's unbolding pending.
    expect(runs(decide(over, 'reject', 'grace'))).toEqual(['Alpha blue gamma']);
    expect(runs(decide(over, 'accept', 'grace'))).toEqual(['Alpha ', 'blue<format>', ' gamma']);
    expect(records(decide(over, 'accept', 'grace'))).toEqual(['blue: ada["strong"]']);
    const settled = EditorState.create({ doc: decide(over, 'accept', 'grace') });
    expect(runs(apply(settled, rejectAllSuggestions).doc)).toEqual([
      'Alpha ',
      'blue<strong>',
      ' gamma',
    ]);
    expect(runs(decided(over, 'accept'))).toEqual(['Alpha blue gamma']);
  });

  it('DOCE-SUGGESTIONS-4.6 relinks a third writer’s change when the one under it is rejected', () => {
    const ada = suggest(selectText(graceBold(), 'blue'), toggleMark(expectPresent(strong)), 'ada');
    const bob = suggest(selectText(ada, 'blue'), toggleMark(expectPresent(strong)), 'bob');
    expect(records(bob.doc)).toEqual(['blue: grace["strong"] ada["strong"] bob["strong"]']);
    // Without Ada's unbolding, Bob's bold changes nothing over Grace's, so it goes.
    expect(records(decide(bob, 'reject', 'ada'))).toEqual(['blue: grace["strong"]']);
    expect(runs(decide(bob, 'reject', 'ada'))).toEqual(['Alpha ', 'blue<strong,format>', ' gamma']);
    expect(runs(decide(bob, 'reject', 'bob'))).toEqual(['Alpha ', 'blue<format,format>', ' gamma']);
    expect(runs(decided(bob, 'reject'))).toEqual(['Alpha blue gamma']);
    expect(runs(decided(bob, 'accept'))).toEqual(['Alpha ', 'blue<strong>', ' gamma']);
  });

  it('DOCE-SUGGESTIONS-4.6 refuses changing a type where the writer’s own change lies under another writer’s', () => {
    const over = suggest(selectText(graceBold(), 'blue'), toggleMark(expectPresent(strong)), 'ada');
    expect(refusal(selectText(over, 'blue'), toggleMark(expectPresent(strong)), 'grace')).toBe(
      'othersFormatting',
    );
    // A type nobody else changed is still Grace's to add to her own change.
    expect(refusal(selectText(over, 'blue'), toggleMark(expectPresent(em)), 'grace')).toBeNull();
  });

  it('DOCE-SUGGESTIONS-4.6 refuses a change over another writer’s suggested block formatting', () => {
    const heading = documentSchema.nodes.heading;
    const graces = suggest(
      selectText(EditorState.create({ doc: read(paragraph('Alpha blue gamma')) }), 'blue'),
      setBlockType(expectPresent(heading), { level: 2 }),
      'grace',
    );
    const state = selectText(graces, 'blue');
    expect(refusal(state, setBlockType(expectPresent(heading), { level: 3 }), 'ada')).toBe(
      'othersFormatting',
    );
    const block = graces.doc.nodeAt(positionOf(graces.doc, 'Alpha') - 1);
    expect(block?.attrs.suggestionFormat).toEqual(expect.objectContaining({ author: 'grace' }));
    // Text formatting inside the block is still recorded beside it.
    expect(refusal(state, toggleMark(expectPresent(em)), 'ada')).toBeNull();
  });

  it('DOCE-SUGGESTIONS-4.6 reads a stored format change that names no types as changing what its record holds otherwise', () => {
    const doc = read({
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'Bold',
          marks: [
            { type: 'bold' },
            { type: 'formatChange', attrs: { id: 'f0000001', author: 'grace', before: [] } },
          ],
        },
      ],
    });
    const state = selectText(EditorState.create({ doc }), 'Bold');
    expect(refusal(state, toggleMark(expectPresent(em)), 'ada')).toBe('othersFormatting');
    expect(runs(apply(state, rejectAllSuggestions).doc)).toEqual(['Bold']);
    const own = suggest(state, toggleMark(expectPresent(em)), 'grace');
    expect(records(own.doc)).toEqual(['Bold: grace["em","strong"]']);
    expect(runs(apply(own, rejectAllSuggestions).doc)).toEqual(['Bold']);
  });

  it('DOCE-SUGGESTIONS-4.4 DOCE-SUGGESTIONS-4.6 stores each writer’s format change with its types and reads them back', () => {
    const both = suggest(selectText(graceBold(), 'blue'), toggleMark(expectPresent(em)), 'ada');
    const stored = writeDocumentFile(both.doc);
    expect(JSON.stringify(stored)).toContain('"changed":["italic"]');
    expect(readDocumentFile(stored, documentSchema).doc.eq(both.doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-1.3 DOCE-SUGGESTIONS-4.6 keeps another writer’s formatting of text its writer deletes again', () => {
    // Grace types "new", Lin suggests making it bold, and Grace deletes her word again: it stays,
    // struck, while Lin's suggestion on it is pending, as text another suggestion holds does.
    const start = EditorState.create({ doc: read(paragraph('Old text')) });
    const at = positionOf(start.doc, ' text');
    const placed = start.apply(start.tr.setSelection(TextSelection.create(start.doc, at)));
    const typed = suggest(
      placed,
      (state, dispatch) => {
        dispatch?.(state.tr.insertText(' new'));
        return true;
      },
      'grace',
    );
    const bolded = suggest(selectText(typed, 'new'), toggleMark(expectPresent(strong)), 'lin');
    expect(
      listSuggestions(bolded.doc)
        .map(({ author }) => author)
        .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(['grace', 'lin']);
    const from = positionOf(bolded.doc, 'new');
    const word = bolded.apply(
      bolded.tr.setSelection(TextSelection.create(bolded.doc, from, from + 'new'.length)),
    );
    const deleted = suggest(
      word,
      (state, dispatch) => {
        dispatch?.(state.tr.deleteSelection());
        return true;
      },
      'grace',
    );
    expect(deleted.doc.textBetween(0, deleted.doc.content.size)).toBe('Old new text');
    expect(listSuggestions(deleted.doc).map(({ author }) => author)).toContain('lin');
  });
});
