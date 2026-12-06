import { history, redo, undo } from 'prosemirror-history';
import type { Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import type { CommentTarget } from '../host/index.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createCommentAnchors, getCommentAnchors, lostCommentThreads } from './comment-anchors.js';
import {
  anchorThreads,
  describeCommentTarget,
  listUnplacedThreads,
  resolveCommentTarget,
} from './comment-targets.js';
import { addCommentAnchor } from './comments.js';
import { markRemote, markSystemChange } from './transaction-kind.js';

const paragraph = (id: string, value: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text: value }],
});

const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

const TEXT = 'The alarm sounds first. Then the alarm repeats. At last the alarm stops.';
const DOC = read(paragraph('aaaa0001', TEXT), paragraph('aaaa0002', 'An alarmist wrote it.'));

// Where the nth "alarm" of the first paragraph starts.
function alarm(doc: Node, nth: number): number {
  let start = -1;
  doc.descendants((node, pos) => {
    if (start < 0 && node.isTextblock) start = pos + 1;
    return start < 0;
  });
  let at = -1;
  for (let seen = 0; seen <= nth; seen++) at = TEXT.indexOf('alarm', at + 1);
  return start + at;
}

function run(state: EditorState, command: Command): EditorState {
  let next = state;
  command(state, (tr) => {
    next = state.apply(tr);
  });
  return next;
}

const plugins = () => [createCommentAnchors(), history()];

// A state whose second "alarm" thread t1 marks.
function marked(): EditorState {
  const from = alarm(DOC, 1);
  const state = EditorState.create({
    doc: DOC,
    selection: TextSelection.create(DOC, from, from + 5),
    plugins: plugins(),
  });
  return run(state, addCommentAnchor('t1'));
}

const SECOND: CommentTarget = {
  ranges: [{ element: 'aaaa0001', start: 33, end: 38, text: 'alarm' }],
  quote: 'alarm',
};

// Deletes the second "alarm" and the space after it.
const deleteWord = (state: EditorState, edit: (tr: Transaction) => Transaction = (tr) => tr) => {
  const from = alarm(state.doc, 1);
  return state.apply(edit(state.tr.delete(from, from + 6)));
};

const anchoredText = (state: EditorState) =>
  getCommentAnchors(state).map((anchor) => `${anchor.thread}@${anchor.from}:${anchor.text}`);

const text = (doc: Node, range: { from: number; to: number } | undefined) =>
  range ? doc.textBetween(range.from - 3, range.to + 1) : null;

describe('threads whose text is deleted', () => {
  it('DOCE-COMMENTS-2.44 keeps a thread whose marked text is deleted unanchored, not on the next same word', () => {
    const state = marked();
    expect(describeCommentTarget(state, 't1')).toEqual(SECOND);
    const deleted = deleteWord(state);
    expect(getCommentAnchors(deleted)).toEqual([]);
    expect([...lostCommentThreads(deleted)]).toEqual(['t1']);
    // The stored target still names the deleted word: placing it is refused while it is lost.
    const threads = [{ id: 't1', state: 'open' as const, target: SECOND }];
    expect(listUnplacedThreads(deleted, threads)).toEqual([]);
    const placed = run(deleted, anchorThreads(threads));
    expect(getCommentAnchors(placed)).toEqual([]);
    // Typing elsewhere keeps it lost.
    const typed = placed.apply(placed.tr.insertText('Now: ', 1));
    expect(run(typed, anchorThreads(threads)).doc.eq(typed.doc)).toBe(true);
    expect(getCommentAnchors(run(typed, anchorThreads(threads)))).toEqual([]);
  });

  it('DOCE-COMMENTS-2.44 brings the anchor back with an undo of the deletion, and loses it again on redo', () => {
    const deleted = deleteWord(marked());
    const back = run(deleted, undo);
    expect(anchoredText(back)).toEqual([`t1@${alarm(DOC, 1)}:alarm`]);
    expect(lostCommentThreads(back).size).toBe(0);
    expect(describeCommentTarget(back, 't1')).toEqual(SECOND);
    const again = run(back, redo);
    expect([...lostCommentThreads(again)]).toEqual(['t1']);
  });

  it('DOCE-COMMENTS-2.44 loses a placed anchor whose text is deleted, and places it back on undo', () => {
    const threads = [{ id: 't1', state: 'open' as const, target: SECOND }];
    const state = run(EditorState.create({ doc: DOC, plugins: plugins() }), anchorThreads(threads));
    expect(anchoredText(state)).toEqual([`t1@${alarm(DOC, 1)}:alarm`]);
    const deleted = deleteWord(state);
    expect(getCommentAnchors(run(deleted, anchorThreads(threads)))).toEqual([]);
    expect(listUnplacedThreads(deleted, threads)).toEqual([]);
    const back = run(deleted, undo);
    expect(anchoredText(back)).toEqual([`t1@${alarm(DOC, 1)}:alarm`]);
    expect(describeCommentTarget(back, 't1')).toEqual(SECOND);
  });

  it("DOCE-COMMENTS-2.44 loses the anchor another writer's change deletes, as the second reader of a room", () => {
    const deleted = deleteWord(marked(), markRemote);
    expect([...lostCommentThreads(deleted)]).toEqual(['t1']);
  });

  it('DOCE-COMMENTS-2.44 places again the threads a system change or a whole new document loses', () => {
    const threads = [{ id: 't1', state: 'open' as const, target: SECOND }];
    const state = run(EditorState.create({ doc: DOC, plugins: plugins() }), anchorThreads(threads));
    const system = deleteWord(state, markSystemChange);
    expect(lostCommentThreads(system).size).toBe(0);
    const replaced = state.apply(state.tr.replaceWith(0, state.doc.content.size, DOC.content));
    expect(lostCommentThreads(replaced).size).toBe(0);
    expect(anchoredText(run(replaced, anchorThreads(threads)))).toEqual([
      `t1@${alarm(DOC, 1)}:alarm`,
    ]);
  });

  it('DOCE-COMMENTS-2.44 places no thread whose stored target has no ranges', () => {
    const lost: CommentTarget = { ranges: [], quote: 'alarm' };
    expect(resolveCommentTarget(DOC, lost)).toBeNull();
    const state = EditorState.create({ doc: DOC, plugins: plugins() });
    expect(
      getCommentAnchors(run(state, anchorThreads([{ id: 't1', state: 'open', target: lost }]))),
    ).toEqual([]);
  });

  it('DOCE-COMMENTS-1.10 finds a target by its text as whole words, in its own element first', () => {
    const moved = read(
      paragraph('bbbb0001', 'An alarmist, then an alarm.'),
      paragraph('aaaa0001', 'No such word, an alarm here.'),
    );
    const range = { element: 'aaaa0001', start: 40, end: 45, text: 'alarm' };
    const target: CommentTarget = { ranges: [range], quote: 'alarm' };
    const found = resolveCommentTarget(moved, target);
    expect(text(moved, found?.ranges[0])).toBe('an alarm ');
    // In another element, only where the word stands alone.
    const elsewhere = { ...target, ranges: [{ ...range, element: 'ffffffff' }] };
    const quoted = resolveCommentTarget(moved, elsewhere);
    expect(text(moved, quoted?.ranges[0])).toBe('an alarm.');
    const partOnly = read(paragraph('bbbb0001', 'An alarmist wrote it.'));
    expect(resolveCommentTarget(partOnly, elsewhere)).toBeNull();
  });
});
