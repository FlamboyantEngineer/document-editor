import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { DecorationSet } from 'prosemirror-view';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile } from '../model/index.js';
import {
  createSearch,
  revealMatchAt,
  SEARCH_MATCH_ATTR,
  searchKey,
  searchState,
  selectNextMatch,
  setSearch,
} from './search.js';
import { MARKED_ALL_LIMIT, markedSpan } from './search-drawn.js';
import { matchAt, NO_MATCHES } from './search-matches.js';

// Paragraphs of `words` words, every one of them a match of `ab`.
function stateOf(paragraphs: number, words: number) {
  const content = Array.from({ length: paragraphs }, () => ({
    type: 'paragraph',
    content: [{ type: 'text', text: Array.from({ length: words }, () => 'ab').join(' ') }],
  }));
  const { doc } = readDocumentFile({ formatVersion: 1, sections: [{ content }] }, documentSchema);
  return EditorState.create({ doc, plugins: [createSearch()] });
}

const commit = (state: EditorState, tr: Transaction) => state.apply(tr);

function run(state: EditorState, command: typeof selectNextMatch) {
  let next = state;
  command(state, (tr) => (next = next.apply(tr)));
  return next;
}

// The marks a search draws: each by its range and whether it is the current match.
function marks(state: EditorState) {
  return (searchKey.getState(state)?.decorations.find() ?? [])
    .map((mark) => ({
      from: mark.from,
      to: mark.to,
      current:
        (mark as unknown as { type: { attrs: Record<string, string> } }).type.attrs[
          SEARCH_MATCH_ATTR
        ] === 'current',
    }))
    .sort((one, other) => one.from - other.from);
}

// The marks the search should draw: the matches marked, the current one as such.
function expectedMarks(state: EditorState) {
  const search = searchState(state);
  if (!search) return [];
  const { start, end } = markedSpan(search);
  const indexes = new Set(Array.from({ length: end - start }, (_, index) => start + index));
  if (search.current >= 0) indexes.add(search.current);
  return [...indexes]
    .sort((one, other) => one - other)
    .map((index) => ({ ...matchAt(search.list, index), current: index === search.current }));
}

// The matches a new search of the same query finds in the same document.
function foundAgain(state: EditorState) {
  const fresh = EditorState.create({ doc: state.doc, plugins: [createSearch()] });
  return searchState(run(fresh, setSearch(searchState(state)?.query ?? '')))?.matches;
}

// The position of the start of a paragraph's text, by its index.
function paragraphStart(state: EditorState, index: number) {
  let found = -1;
  let seen = 0;
  state.doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.type.name !== 'paragraph') return true;
    if (seen === index) found = pos + 1;
    seen += 1;
    return false;
  });
  return found;
}

describe('search with many matches', () => {
  it('DOCE-SEARCH-1.1 follows typing inside, before and after a match and across a block edge with 10,000 matches', () => {
    let state = run(stateOf(100, 100), setSearch('ab'));
    expect(searchState(state)?.list.length).toBe(10_000);
    state = run(state, revealMatchAt(5_000));
    const middle = paragraphStart(state, 50);
    const edits: ((each: EditorState) => Transaction)[] = [
      // Inside a match: it is no longer one.
      (each) => each.tr.insertText('x', middle + 1),
      // Before a match, and after one: a new match where the typed text completes one.
      (each) => each.tr.insertText('zz', middle + 6),
      (each) => each.tr.insertText(' ab', middle + 11),
      // Typing that removes text within one block.
      (each) => each.tr.delete(middle + 20, middle + 25),
      // Across a block edge: the paragraph joined with the one before, then split again.
      (each) => each.tr.delete(middle - 2, middle),
      (each) => each.tr.split(middle + 30),
      // Typing in two blocks at once, far apart.
      (each) =>
        each.tr
          .insertText('ab', paragraphStart(each, 3))
          .insertText('ab', paragraphStart(each, 90)),
    ];
    for (const edit of edits) {
      const before = searchState(state);
      const was = before ? matchAt(before.list, before.current) : undefined;
      const tr = edit(state);
      state = commit(state, tr);
      const after = searchState(state);
      expect(after?.matches).toEqual(foundAgain(state));
      expect(after?.list.length).toBe(after?.matches.length);
      // The current match stays where it now starts.
      const start = was ? tr.mapping.map(was.from) : 0;
      const index = after?.matches.findIndex((match) => match.from >= start) ?? -1;
      expect(after?.current).toBe(Math.max(index, 0));
      expect(marks(state)).toEqual(expectedMarks(state));
    }
  });

  it('DOCE-SEARCH-1.8 marks only the matches of the drawn range above a thousand matches, and the current one', () => {
    let state = run(stateOf(40, 100), setSearch('ab'));
    const count = searchState(state)?.list.length ?? 0;
    expect(count).toBeGreaterThan(MARKED_ALL_LIMIT);
    // Before a view tells where the reader is, as many as are all marked, around the current one.
    expect(marks(state)).toHaveLength(MARKED_ALL_LIMIT);
    expect(marks(state)).toEqual(expectedMarks(state));
    const drawn = { from: paragraphStart(state, 10), to: paragraphStart(state, 12) };
    state = commit(state, state.tr.setMeta(searchKey, { drawn }));
    expect(marks(state)).toEqual(expectedMarks(state));
    expect(marks(state).length).toBeLessThan(300);
    // A current match outside the drawn range is marked too, and stays marked as typing follows.
    state = run(state, revealMatchAt(count - 1));
    expect(marks(state).filter((mark) => mark.current)).toEqual([
      { ...matchAt(searchState(state)?.list ?? NO_MATCHES, count - 1), current: true },
    ]);
    state = commit(state, state.tr.insertText('ab ', paragraphStart(state, 11)));
    state = commit(state, state.tr.insertText('ab ', paragraphStart(state, 1)));
    expect(marks(state)).toEqual(expectedMarks(state));
    expect(searchState(state)?.drawn?.from).toBe(drawn.from + 3);
    // Moving the drawn range marks the matches there instead.
    const later = { from: paragraphStart(state, 30), to: paragraphStart(state, 31) };
    state = commit(state, state.tr.setMeta(searchKey, { drawn: later }));
    expect(marks(state)).toEqual(expectedMarks(state));
    expect(marks(state).some((mark) => mark.from >= later.from && mark.to <= later.to)).toBe(true);
  });

  it('DOCE-SEARCH-1.2 moves the current match by redrawing only it and the one before', () => {
    let state = run(stateOf(100, 100), setSearch('ab'));
    state = commit(state, state.tr.setSelection(TextSelection.create(state.doc, 1)));
    const create = vi.spyOn(DecorationSet, 'create');
    state = run(state, selectNextMatch);
    expect(create.mock.calls.every(([, decorations]) => decorations.length <= 2)).toBe(true);
    create.mockRestore();
    expect(marks(state)).toEqual(expectedMarks(state));
  });
});
