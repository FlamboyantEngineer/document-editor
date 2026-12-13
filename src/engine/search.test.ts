import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { history, redo, undo } from 'prosemirror-history';
import { Node } from 'prosemirror-model';
import {
  type Command,
  EditorState,
  Plugin,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import { DecorationSet, EditorView } from 'prosemirror-view';
import { describe, expect, it, vi } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { decorationAttrs } from '../../test/decorations.js';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance } from '../../test/narrowing.js';
import { parseDocumentFile } from '../../test/stored-files.js';
import {
  BASE_TEMPLATE,
  readDocumentFile,
  type StoredNode,
  writeDocumentFile,
} from '../model/index.js';
import { createDocumentEditing } from './document-editing.js';
import { createEditLock } from './edit-lock.js';
import {
  createSearch,
  getSearchSeed,
  leaveSearch,
  replaceAllMatches,
  replaceAllMatchesWithResult,
  replaceMatch,
  revealMatchAt,
  SEARCH_MATCH_ATTR,
  SEARCH_RESULT_ATTR,
  searchKey,
  searchPaneKey,
  searchState,
  selectNextMatch,
  selectPreviousMatch,
  setSearch,
} from './search.js';
import { listSearchResults } from './search-results.js';
import {
  findMatches,
  isMatchReplaceable,
  replaceableMatches,
  searchedText,
} from './search-text.js';
import { suggestTransaction } from './suggestions.js';

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

function stateOf(...values: string[]) {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content: values.map(paragraph) }] },
    documentSchema,
  ).doc;
  return EditorState.create({ doc, plugins: [createSearch()] });
}

function run(state: EditorState, command: Command): EditorState {
  let next = state;
  expect(command(state, (tr) => (next = next.apply(tr)))).toBe(true);
  return next;
}

const textOf = (state: EditorState) => state.doc.textBetween(0, state.doc.content.size, '|');
const selected = (state: EditorState) =>
  state.doc.textBetween(state.selection.from, state.selection.to);
const marks = (each: EditorState) =>
  (searchKey.getState(each)?.decorations.find() ?? []).map((decoration) => [
    decoration.from,
    decoration.to,
    decorationAttrs(decoration)[SEARCH_MATCH_ATTR],
  ]);

describe('search', () => {
  it.each([replaceMatch, replaceAllMatches])(
    'DOCE-SEARCH-1.4 keeps typing after a replacement in its own undo step',
    (replace) => {
      const initial = stateOf('one');
      let state = EditorState.create({ doc: initial.doc, plugins: [createSearch(), history()] });
      state = run(state, setSearch('one'));
      state = run(state, replace('three'));
      state = state.apply(state.tr.insertText('!', firstTextAt(state) + 'three'.length));
      expect(textOf(state)).toBe('three!');
      state = run(state, undo);
      expect(textOf(state)).toBe('three');
      state = run(state, undo);
      expect(state.doc.eq(initial.doc)).toBe(true);
      state = run(run(state, redo), redo);
      expect(textOf(state)).toBe('three!');
    },
  );

  it('DOCE-SEARCH-1.4 keeps an appended edit in the replacement undo step', () => {
    const initial = stateOf('one');
    const normalize = new Plugin({
      appendTransaction(trs, _old, state) {
        if (!trs.some((tr) => tr.docChanged) || textOf(state) !== 'three') return null;
        return state.tr.insertText('.', firstTextAt(state) + 'three'.length);
      },
    });
    let state = EditorState.create({
      doc: initial.doc,
      plugins: [createSearch(), normalize, history()],
    });
    state = run(run(state, setSearch('one')), replaceMatch('three'));
    expect(textOf(state)).toBe('three.');
    state = state.apply(state.tr.insertText('!', firstTextAt(state) + 'three.'.length));
    state = run(state, undo);
    expect(textOf(state)).toBe('three.');
    expect(run(state, undo).doc.eq(initial.doc)).toBe(true);
  });

  it('DOCE-SEARCH-1.4 closes the history of the actual edit when the host rewrites a replacement as a suggestion', () => {
    const initial = run(stateOf('one'), setSearch('one'));
    const view: EditorView = new EditorView(document.createElement('div'), {
      state: initial,
      dispatchTransaction(source) {
        // A paged host computes a candidate state, then commits the rewritten transaction.
        const proposed = view.state.applyTransaction(source);
        const actual = suggestTransaction(source, view.state, { author: 'lab', newId: () => 's1' });
        if (actual) view.updateState(actual === source ? proposed.state : view.state.apply(actual));
      },
    });
    try {
      expect(replaceMatch('three')(view.state, view.dispatch, view)).toBe(true);
      expect(textOf(view.state)).toMatch(/one.*three|three.*one/);
    } finally {
      view.destroy();
    }
  });

  it.each([
    { beforeSearch: true, command: replaceMatch },
    { beforeSearch: false, command: replaceMatch },
    { beforeSearch: true, command: replaceAllMatches },
    { beforeSearch: false, command: replaceAllMatches },
  ])(
    'DOCE-SEARCH-1.4 isolates a queued replacement with a normalizer before search: $beforeSearch, $command.name',
    ({ beforeSearch, command }) => {
      const draft = stateOf('one');
      const initial = draft.apply(
        draft.tr.setNodeAttribute(firstTextAt(draft) - 1, 'dataId', '1234abcd'),
      );
      const normalizer = new Plugin({
        appendTransaction(trs, _previous, state) {
          if (
            !trs.some((tr) => tr.docChanged) ||
            textOf(state) !== 'new' ||
            state.doc.attrs.language === 'fr'
          )
            return null;
          return state.tr.setDocAttribute('language', 'fr');
        },
      });
      const search = createSearch();
      const editors = createDocumentEditing(documentSchema);
      let state = EditorState.create({
        doc: initial.doc,
        plugins: beforeSearch ? [normalizer, ...editors, search] : [search, ...editors, normalizer],
      });
      state = run(state, setSearch('one'));
      const queue: Transaction[] = [];
      expect(command('new')(state, (tr) => queue.push(tr))).toBe(true);
      expect(queue).toHaveLength(1);
      const [replacement] = queue;
      if (!replacement) throw Error('A replacement was queued');
      state = state.apply(replacement);
      expect(textOf(state)).toBe('new');
      expect(state.doc.attrs.language).toBe('fr');
      state = state.apply(state.tr.setMeta('host-notification', true));
      state = state.reconfigure({ plugins: state.plugins });
      const end = firstTextAt(state) + 'new'.length;
      state = state.apply(state.tr.insertText('a', end));
      state = state.apply(state.tr.insertText('b', end + 1));
      expect(textOf(state)).toBe('newab');
      state = run(state, undo);
      expect(textOf(state)).toBe('new');
      expect(state.doc.attrs.language).toBe('fr');
      state = run(state, undo);
      expect(state.doc.toJSON()).toEqual(initial.doc.toJSON());
      expect(undo(state)).toBe(false);
      state = run(run(state, redo), redo);
      expect(textOf(state)).toBe('newab');
    },
  );

  it('DOCE-SEARCH-1.1 finds a query in every text block, by case and whole words', () => {
    let state = run(stateOf('The log, the Logger.', 'A log entry'), setSearch('log'));
    expect(searchKey.getState(state)?.matches).toHaveLength(3);
    state = run(state, setSearch('log', { caseSensitive: true }));
    expect(searchKey.getState(state)?.matches).toHaveLength(2);
    state = run(state, setSearch('log', { wholeWord: true }));
    expect(searchKey.getState(state)?.matches).toHaveLength(2);
    state = run(state, setSearch(''));
    expect(searchKey.getState(state)?.matches).toEqual([]);
  });

  it('DOCE-SEARCH-1.1 finds nothing for spaces alone, and keeps a word through its combining marks', () => {
    let state = run(stateOf('one two three'), setSearch('   '));
    expect(searchKey.getState(state)?.matches).toEqual([]);
    // "cafe" followed by a combining acute accent is one word, not "cafe" and a mark.
    state = run(stateOf('cafe\u0301 and cafe'), setSearch('cafe', { wholeWord: true }));
    expect(searchKey.getState(state)?.matches).toHaveLength(1);
  });

  it('DOCE-SEARCH-1.1 stores display offsets by inline run in a long marked paragraph', () => {
    const size = 100_000;
    const block = documentSchema.node('paragraph', null, [
      documentSchema.text('x'.repeat(size)),
      documentSchema.text('needle', [documentSchema.mark('strong')]),
    ]);
    expect(searchedText(block, 0, {}).spans).toHaveLength(2);
    const doc = documentSchema.node('doc', null, block);
    let state = EditorState.create({ doc, plugins: [createSearch()] });
    state = run(state, setSearch('xneedle'));
    expect(searchState(state)?.matches).toEqual([{ from: size, to: size + 7 }]);
    expect(listSearchResults(state)[0]).toMatchObject({ start: size - 1, end: size + 6 });
  });

  it('DOCE-SEARCH-1.1 finds every occurrence in a densely matching paragraph', () => {
    const size = 140_000;
    const { doc } = stateOf('a'.repeat(size));
    expect(findMatches(doc, { query: 'a', options: {} })).toHaveLength(size);
  });

  it('DOCE-SEARCH-1.1 redraws a densely matching paragraph without removing each mark', () => {
    const size = 300;
    const state = run(stateOf('a'.repeat(size), 'a'), setSearch('a'));
    const remove = vi.spyOn(DecorationSet.prototype, 'remove');
    const typed = state.apply(state.tr.insertText('a', state.selection.from));
    expect(remove.mock.calls.every(([decorations]) => decorations.length < size)).toBe(true);
    expect(searchState(typed)?.matches).toHaveLength(size + 2);
    expect(searchState(typed)?.decorations.find()).toHaveLength(size + 2);
  });

  it('DOCE-SEARCH-3.1 reads a matching block once for all of its result previews', () => {
    const size = 300;
    const state = run(stateOf('a'.repeat(size), 'a'), setSearch('a'));
    const block = state.doc.resolve(firstTextAt(state)).parent;
    const children = vi.spyOn(Node.prototype, 'forEach');
    const ranges = vi.spyOn(Node.prototype, 'nodesBetween');
    const results = listSearchResults(state);
    expect(children.mock.contexts.filter((node) => node === block)).toHaveLength(1);
    expect(ranges.mock.contexts.filter((node) => node === block).length).toBeLessThanOrEqual(1);
    expect(results[size - 1]).toMatchObject({ start: size - 1, end: size, replaceable: true });
    expect(results[size]).toMatchObject({ source: 'a', start: 0, end: 1 });
  });

  it('DOCE-SEARCH-1.1 leaves the footnote areas out', () => {
    const doc = documentSchema.node('doc', null, [
      documentSchema.node('page_section', null, [
        documentSchema.node('page', null, [
          documentSchema.node('page_header', null, [
            documentSchema.node('paragraph', null, [documentSchema.text('Head')]),
          ]),
          documentSchema.node('page_content', null, [
            documentSchema.node('paragraph', null, [documentSchema.text('Body note')]),
          ]),
          documentSchema.node('page_footnotes', null, [
            documentSchema.node('footnote_entry', { footnoteId: 'note-1' }, [
              documentSchema.text('A note'),
            ]),
          ]),
          documentSchema.node('page_footer', null, [
            documentSchema.node('paragraph', null, [documentSchema.text('Foot')]),
          ]),
        ]),
      ]),
    ]);
    const state = run(EditorState.create({ doc, plugins: [createSearch()] }), setSearch('note'));
    expect(searchKey.getState(state)?.matches).toHaveLength(1);
  });

  it('DOCE-SEARCH-1.1 follows typed text by searching again only the blocks it changed', () => {
    let state = run(stateOf('log one', 'two', 'log three', 'log four'), setSearch('log'));
    state = run(state, selectNextMatch);
    let typedAt = -1;
    state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'two') typedAt = pos + 3;
    });
    const descendants = vi.spyOn(Node.prototype, 'descendants');
    const typed = state.apply(state.tr.insertText('lo', typedAt).insertText('g', typedAt + 2));
    const walked = descendants.mock.contexts.filter(
      (node) => expectInstance(node, Node).type.name === 'doc',
    ).length;
    descendants.mockRestore();
    expect(walked).toBe(0);
    const fresh = run(
      EditorState.create({ doc: typed.doc, plugins: [createSearch()] }),
      setSearch('log'),
    );
    const found = searchState(typed);
    expect(found?.matches).toEqual(searchState(fresh)?.matches);
    expect(found?.matches).toHaveLength(4);
    expect(marks(typed).map(([from, to]) => [from, to])).toEqual(
      found?.matches.map((match) => [match.from, match.to]),
    );
    expect(marks(typed).filter(([, , kind]) => kind === 'current')).toHaveLength(1);
    expect(marks(typed)[found?.current ?? -1]?.[2]).toBe('current');
  });

  it('DOCE-SEARCH-1.2 moves between matches, wrapping around', () => {
    let state = run(stateOf('one two one two one'), setSearch('one'));
    state = run(state, selectNextMatch);
    expect(searchKey.getState(state)?.current).toBe(1);
    expect(selected(state)).toBe('one');
    state = run(state, selectPreviousMatch);
    state = run(state, selectPreviousMatch);
    expect(searchKey.getState(state)?.current).toBe(2);
  });

  it('DOCE-SEARCH-1.1 starts at the next match when the previous one ends at the selection', () => {
    const initial = stateOf('catcat');
    const start = firstTextAt(initial) + 3;
    const state = initial.apply(initial.tr.setSelection(TextSelection.create(initial.doc, start)));
    expect(searchState(run(state, setSearch('cat')))?.current).toBe(1);
  });

  it('DOCE-SEARCH-1.3 replaces a single result without searching untouched paragraphs again', () => {
    const state = run(stateOf('A dog', 'one dog', 'two dogs'), setSearch('dog'));
    const found = run(state, selectNextMatch);
    const walks = vi.spyOn(Node.prototype, 'descendants');
    const next = run(found, replaceMatch('doghouse'));
    expect(walks.mock.contexts).not.toContain(found.doc);
    expect(walks.mock.contexts).not.toContain(next.doc);
    walks.mockRestore();
    expect(textOf(next)).toBe('A dog|one doghouse|two dogs');
    expect(searchState(next)?.matches).toEqual(
      findMatches(next.doc, { query: 'dog', options: {} }),
    );
    expect(searchState(next)?.current).toBe(2);
    expect(marks(next).map(([, , kind]) => kind)).toEqual(['match', 'match', 'current']);
  });

  it('DOCE-SEARCH-1.3 replaces the current match or all of them', () => {
    let state = run(stateOf('cat and cat', 'cat'), setSearch('cat'));
    state = run(state, replaceMatch('dog'));
    expect(textOf(state)).toBe('dog and cat|cat');
    expect(searchKey.getState(state)?.matches).toHaveLength(2);
    state = run(state, replaceAllMatches('cow'));
    expect(textOf(state)).toBe('dog and cow|cow');
    expect(searchKey.getState(state)?.matches).toEqual([]);
  });

  it.each([
    ['Replace', replaceMatch],
    ['Replace All', replaceAllMatches],
  ] as const)(
    'DOCE-SEARCH-1.3 keeps a one-character comment anchor through %s',
    (_label, replace) => {
      const marks = [{ type: 'comment', attrs: { thread: 'thread-1' } }];
      const state = stateWith([
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Before ' },
            { type: 'text', text: 'x', marks },
            { type: 'text', text: ' after' },
          ],
        },
      ]);
      const found = run(state, setSearch('x'));
      const stored = writeDocumentFile(run(found, replace('marked')).doc);
      expect(stored.sections[0]?.content[0]?.content).toEqual([
        { type: 'text', text: 'Before ' },
        { type: 'text', text: 'marked', marks },
        { type: 'text', text: ' after' },
      ]);
    },
  );

  it('DOCE-SEARCH-1.3 finds each search again after a replace all, from where its match was', () => {
    const plain = stateOf('a cat, a cat', 'cat and cat', 'one cat');
    let state = plain.reconfigure({ plugins: [...plain.plugins, createSearch('pane')] });
    state = run(state, setSearch('cat'));
    state = run(state, setSearch('a', {}, 'pane'));
    state = run(state, selectNextMatch);
    state = run(state, selectNextMatch);
    state = run(state, revealMatchAt(2, 'pane'));
    state = run(state, replaceAllMatches('cats'));
    expect(textOf(state)).toBe('a cats, a cats|cats and cats|one cats');
    for (const scope of ['find', 'pane'] as const) {
      const search = searchState(state, scope);
      // The same matches as a search of the document after the change.
      const query = { query: search?.query ?? '', options: {} };
      expect(search?.matches, scope).toEqual(findMatches(state.doc, query));
    }
    // Each current match is the first at or after where it was: the third "cat", the third "a".
    expect(searchState(state)?.current).toBe(2);
    expect(selected(run(state, leaveSearch()))).toBe('cat');
    expect(searchState(state, 'pane')?.current).toBe(2);
  });

  it('DOCE-SEARCH-1.3 DOCE-SEARCH-1.4 reads the matches a replace all replaces in one walk, as one by one', () => {
    const fixtures = join(import.meta.dirname, '../../test/fixtures/documents');
    for (const file of readdirSync(fixtures).filter((name) => name.endsWith('.json'))) {
      const doc = readFixture(parseDocumentFile(readFileSync(join(fixtures, file), 'utf8'), file));
      const lock = createEditLock({ isLocked: (_doc, pos) => pos % 11 === 0 });
      const state = EditorState.create({ doc, plugins: [createSearch(), lock] });
      for (const query of ['e', 'th', ' ', '1']) {
        const matches = findMatches(doc, { query, options: {} });
        const oneByOne = matches
          .filter((match) => isMatchReplaceable(state, match))
          .map((match) => ({ match, marks: doc.nodeAt(match.from)?.marks ?? [] }));
        expect(replaceableMatches(state, matches), `${file} ${query}`).toEqual(oneByOne);
      }
    }
  });

  it('DOCE-SEARCH-1.3 replaces densely marked matches in one walk through their inline runs', () => {
    const size = 300;
    const inline = Array.from({ length: size }, (_, index) =>
      documentSchema.text('a', index % 2 === 0 ? [documentSchema.mark('strong')] : []),
    );
    const block = documentSchema.node('paragraph', null, inline);
    const doc = documentSchema.node('doc', null, block);
    const state = EditorState.create({ doc, plugins: [createSearch()] });
    const found = run(state, setSearch('a'));
    const matches = searchState(found)?.matches ?? [];
    const forEach = vi.spyOn(Node.prototype, 'forEach');
    const replaceable = replaceableMatches(found, matches);
    const scans = forEach.mock.contexts.filter((node) => node === block).length;
    forEach.mockRestore();
    expect(scans).toBeLessThanOrEqual(1);
    expect(replaceable.map(({ marks }) => marks)).toEqual(inline.map(({ marks }) => marks));
    const replaced = run(found, replaceAllMatches('X'));
    expect(
      replaced.doc.firstChild?.content.content.map((node) => ({
        text: node.text,
        marks: node.marks,
      })),
    ).toEqual(inline.map(({ marks }) => ({ text: 'X', marks })));
  });

  it('DOCE-SEARCH-1.3 goes on to the match after a replacement that holds the query', () => {
    let state = run(stateOf('a cat and a cat'), setSearch('cat'));
    state = run(state, replaceMatch('cats'));
    expect(searchKey.getState(state)?.current).toBe(1);
    state = run(state, replaceMatch('cats'));
    expect(textOf(state)).toBe('a cats and a cats');
  });

  it('DOCE-SEARCH-1.3 goes on to the match after a replacement, not back to the one before it', () => {
    let state = run(stateOf('ababab'), setSearch('ab'));
    state = run(state, selectNextMatch);
    state = run(state, replaceMatch('X'));
    expect(textOf(state)).toBe('abXab');
    expect(searchKey.getState(state)?.current).toBe(1);
    state = run(state, replaceMatch('X'));
    expect(textOf(state)).toBe('abXX');
    // After the last match the search wraps to the first.
    expect(searchKey.getState(state)?.current).toBe(0);
  });

  it('DOCE-SEARCH-1.4 leaves matches in locked content found and unchanged', () => {
    const doc = stateOf('cat here', 'Fixed cat').doc;
    let state = EditorState.create({
      doc,
      plugins: [
        createSearch(),
        createEditLock({
          isLocked: (node, pos) => node.resolve(pos).parent.textContent.startsWith('Fixed'),
        }),
      ],
    });
    state = run(state, setSearch('cat'));
    state = run(state, replaceAllMatches('dog'));
    expect(textOf(state)).toBe('dog here|Fixed cat');
    expect(searchKey.getState(state)?.matches).toHaveLength(1);
    expect(replaceAllMatches('dog')(state)).toBe(false);
  });

  it('DOCE-SEARCH-1.4 replaces the editable matches when an interior character is locked', () => {
    const state = stateOf('cat cat');
    const first = firstTextAt(state);
    const locked = state.reconfigure({
      plugins: [...state.plugins, createEditLock({ isLocked: (_doc, pos) => pos === first + 1 })],
    });
    const found = run(locked, setSearch('cat'));
    expect(listSearchResults(found).map(({ replaceable }) => replaceable)).toEqual([false, true]);
    expect(replaceMatch('dog')(found)).toBe(false);
    const replaced = run(found, replaceAllMatches('dog'));
    expect(textOf(replaced)).toBe('cat dog');
    expect(searchState(replaced)?.matches).toEqual([{ from: first, to: first + 3 }]);
  });

  it('DOCE-SEARCH-3.2 reports zero committed replacements for a refused transaction', () => {
    const start = run(stateOf('cat cat'), setSearch('cat'));
    const block = new Plugin({ filterTransaction: (tr) => !tr.docChanged });
    const state = start.reconfigure({ plugins: [...start.plugins, block] });
    const view = new EditorView(document.createElement('div'), { state });
    const onCommit = vi.fn();
    const result = replaceAllMatchesWithResult(view, 'dog', { onCommit });
    expect(result).toEqual({ status: 'refused', replaced: 0, skipped: 2, locked: 0 });
    expect(textOf(view.state)).toBe('cat cat');
    expect(onCommit).not.toHaveBeenCalled();
    view.destroy();
  });

  it('DOCE-SEARCH-1.4 keeps a replacement when it causes a different match to become locked', () => {
    const state = stateOf('cat cat');
    const first = firstTextAt(state);
    const locked = state.reconfigure({
      plugins: [
        ...state.plugins,
        createEditLock({
          isLocked: (doc, pos) => pos === first + 1 && doc.textContent.endsWith('dog'),
        }),
      ],
    });
    const found = run(locked, setSearch('cat'));
    expect(listSearchResults(found).map(({ replaceable }) => replaceable)).toEqual([true, true]);
    const replaced = run(found, replaceAllMatches('dog'));
    expect(textOf(replaced)).toBe('cat dog');
    expect(listSearchResults(replaced).map(({ replaceable }) => replaceable)).toEqual([false]);
  });

  it('DOCE-SEARCH-1.4 leaves a match in an embed found and replaces the others', () => {
    const embed: StoredNode = {
      type: 'embed',
      attrs: { id: 'e0000001', kind: 'data-set', source: 'set-7', snapshot: 'r1', label: 'Set 7' },
      content: [paragraph('pump total 42')],
    };
    const doc = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [paragraph('The pump starts.'), embed, paragraph('A pump stops.')],
          },
        ],
      },
      documentSchema,
    ).doc;
    let state = EditorState.create({
      doc,
      plugins: [...createDocumentEditing(documentSchema), createSearch()],
    });
    state = run(state, setSearch('pump'));
    expect(listSearchResults(state).map((result) => result.replaceable)).toEqual([
      true,
      false,
      true,
    ]);
    // Applied as a view does, so the embed's own lock would drop a change reaching into it whole.
    expect(
      replaceAllMatches('motor')(state, (tr) => (state = state.applyTransaction(tr).state)),
    ).toBe(true);
    expect(textOf(state)).toBe('The motor starts.|pump total 42|A motor stops.');
    expect(replaceMatch('motor')(state)).toBe(false);
  });

  it('DOCE-SEARCH-3.1 gives each match in the text of its block, under its heading', () => {
    const doc = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              paragraph('A log before any heading.'),
              { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Power' }] },
              paragraph('The log keeps each log.'),
            ],
          },
        ],
      },
      documentSchema,
    ).doc;
    let state = EditorState.create({ doc, plugins: [createSearch()] });
    state = run(state, setSearch('log'));
    expect(listSearchResults(state, { template: BASE_TEMPLATE })).toEqual([
      {
        index: 0,
        source: 'A log before any heading.',
        start: 2,
        end: 5,
        heading: null,
        replaceable: true,
      },
      {
        index: 1,
        source: 'The log keeps each log.',
        start: 4,
        end: 7,
        heading: '1. Power',
        replaceable: true,
      },
      {
        index: 2,
        source: 'The log keeps each log.',
        start: 19,
        end: 22,
        heading: '1. Power',
        replaceable: true,
      },
    ]);
  });

  it('DOCE-SEARCH-3.1 reveals a match without moving the selection', () => {
    let state = run(stateOf('one two one two one'), setSearch('one'));
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 5)));
    state = run(state, revealMatchAt(2));
    expect(searchKey.getState(state)?.current).toBe(2);
    expect(state.selection.from).toBe(5);
    expect(state.selection.empty).toBe(true);
    expect(revealMatchAt(5)(state)).toBe(false);
  });
});

// A paragraph holding a mention of a person, a template variable showing a value, and text.
const withInlineNodes = (): StoredNode => ({
  type: 'paragraph',
  content: [
    { type: 'text', text: 'Ask ' },
    { type: 'mention', attrs: { person: 'u-1', label: 'Ana' } },
    { type: 'text', text: ' about ' },
    {
      type: 'variable',
      attrs: { key: 'model' },
      content: [{ type: 'text', text: 'Pump 7' }],
    },
    { type: 'text', text: ' and pump care.' },
  ],
});

// Where the first text block's text starts.
function firstTextAt(state: EditorState): number {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock) at = pos + 1;
    return at < 0;
  });
  return at;
}

function stateWith(content: StoredNode[]) {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  ).doc;
  return EditorState.create({ doc, plugins: [createSearch(), createSearch('pane')] });
}

describe('search scopes, inline nodes and seeding', () => {
  it('DOCE-SEARCH-1.6 searches and previews a refreshed variable using its stored value', () => {
    let state = stateWith([withInlineNodes()]);
    state = state.apply(state.tr.setDocAttribute('values', { model: 'Unit 25' }));
    state = run(state, setSearch('25'));
    const matches = searchState(state)?.matches ?? [];
    expect(matches).toHaveLength(1);
    const result = listSearchResults(state)[0];
    expect(result?.source.slice(result.start, result.end)).toBe('Unit 25');
    expect(result?.replaceable).toBe(false);
    const [match] = matches;
    if (!match) throw new Error('No match for the variable');
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, match.from, match.to)),
    );
    expect(getSearchSeed(state)).toBe('Unit 25');
    state = state.apply(state.tr.setDocAttribute('values', { model: '' }));
    expect(searchState(state)?.matches).toHaveLength(0);
    expect(getSearchSeed(state)).toBe('￼');
    expect(searchState(run(state, setSearch('Pump 7')))?.matches).toHaveLength(0);
  });

  it('DOCE-SEARCH-1.6 counts a whole inline object once and highlights it when stepping back', () => {
    const state = stateWith([
      {
        type: 'paragraph',
        content: [
          { type: 'mention', attrs: { person: 'u-1', label: 'Grace Hopper' } },
          { type: 'text', text: ' and a lamp' },
        ],
      },
    ]);
    const found = run(state, setSearch('p'));
    expect(searchState(found)?.matches).toHaveLength(2);
    const previous = run(run(found, selectNextMatch), selectPreviousMatch);
    const view = new EditorView(document.createElement('div'), { state: previous });
    try {
      expect(view.dom.querySelectorAll(`[${SEARCH_MATCH_ATTR}]`)).toHaveLength(2);
      expect(view.dom.querySelector(`[${SEARCH_MATCH_ATTR}="current"]`)).toHaveTextContent(
        '@Grace Hopper',
      );
    } finally {
      view.destroy();
    }
  });

  it('DOCE-SEARCH-3.2 follows edits without building highlights while the pane is hidden', () => {
    const doc = stateOf('one dog').doc;
    const initial = EditorState.create({ doc, plugins: [createSearch('pane')] });
    const hidden = run(run(initial, setSearch('dog', {}, 'pane')), leaveSearch('pane'));
    const highlights = vi.spyOn(DecorationSet, 'create');
    const typed = hidden.apply(hidden.tr.insertText('dog ', hidden.selection.from));
    expect(highlights).not.toHaveBeenCalled();
    highlights.mockRestore();
    expect(searchState(typed, 'pane')?.matches).toHaveLength(2);
    expect(searchState(typed, 'pane')?.decorations.find()).toEqual([]);
    const shown = run(typed, revealMatchAt(0, 'pane'));
    expect(searchState(shown, 'pane')?.decorations.find()).toHaveLength(2);
  });

  it('DOCE-SEARCH-3.2 leaves a search: the matches kept, unmarked, the current one selected', () => {
    const doc = stateOf('One cat, two cats.').doc;
    let state = EditorState.create({ doc, plugins: [createSearch('pane')] });
    state = run(state, setSearch('cat', {}, 'pane'));
    state = run(state, revealMatchAt(1, 'pane'));
    state = run(state, leaveSearch('pane'));
    const search = searchState(state, 'pane');
    expect(search?.matches).toHaveLength(2);
    expect(search?.decorations.find()).toEqual([]);
    expect(selected(state)).toBe('cat');
    expect(state.selection.from).toBe(search?.matches[1]?.from);
    // Moving the search marks the matches again.
    state = run(state, revealMatchAt(0, 'pane'));
    expect(searchState(state, 'pane')?.decorations.find()).toHaveLength(2);
  });

  it('DOCE-SEARCH-1.5 keeps the find bar and the pane searches apart', () => {
    let state = stateWith([paragraph('cat and dog and cat')]);
    state = run(state, setSearch('cat'));
    state = run(state, setSearch('dog', {}, 'pane'));
    expect(searchState(state)?.matches).toHaveLength(2);
    expect(searchState(state, 'pane')?.matches).toHaveLength(1);
    state = run(state, selectNextMatch);
    expect(searchKey.getState(state)?.current).toBe(1);
    expect(searchPaneKey.getState(state)?.current).toBe(0);
    state = run(state, replaceAllMatches('cow', 'pane'));
    expect(textOf(state)).toBe('cat and cow and cat');
    expect(searchState(state)?.matches).toHaveLength(2);
    const view = new EditorView(document.createElement('div'), {
      state: run(state, setSearch('cat', {}, 'pane')),
    });
    expect(view.dom.querySelectorAll(`[${SEARCH_MATCH_ATTR}]`)).toHaveLength(2);
    expect(view.dom.querySelectorAll(`[${SEARCH_RESULT_ATTR}="current"]`)).toHaveLength(1);
    view.destroy();
  });

  it('DOCE-SEARCH-1.5 replaces from the pane without moving the selection', () => {
    let state = run(stateWith([paragraph('cat and cat')]), setSearch('cat', {}, 'pane'));
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 6)));
    state = run(state, revealMatchAt(1, 'pane'));
    state = run(state, replaceMatch('dog', 'pane'));
    expect(textOf(state)).toBe('cat and dog');
    expect(state.selection.from).toBe(6);
  });

  it('DOCE-SEARCH-1.6 finds the text inline nodes show, and never replaces it', () => {
    let state = run(stateWith([withInlineNodes()]), setSearch('@Ana'));
    expect(searchState(state)?.matches).toHaveLength(1);
    expect(replaceMatch('Bo')(state)).toBe(false);
    state = run(state, setSearch('pump'));
    expect(searchState(state)?.matches).toHaveLength(2);
    expect(listSearchResults(state).map((result) => result.replaceable)).toEqual([false, true]);
    expect(listSearchResults(state)[0]).toMatchObject({
      source: 'Ask @Ana about Pump 7 and pump care.',
      start: 15,
      end: 21,
    });
    state = run(state, replaceAllMatches('valve'));
    expect(textOf(state)).toContain('Pump 7 and valve care.');
    expect(searchState(state)?.matches).toHaveLength(1);
    expect(replaceAllMatches('valve')(state)).toBe(false);
  });

  it('DOCE-SEARCH-1.7 seeds a search with the text selected in one block', () => {
    const state = stateWith([withInlineNodes(), paragraph('Second block')]);
    const start = firstTextAt(state);
    const select = (from: number, to: number) =>
      state.apply(state.tr.setSelection(TextSelection.create(state.doc, start + from, start + to)));
    expect(getSearchSeed(state)).toBeNull();
    // "Ask " and the mention after it.
    expect(getSearchSeed(select(0, 5))).toBe('Ask @Ana');
    expect(getSearchSeed(select(1, 3))).toBe('sk');
    expect(getSearchSeed(select(0, 40))).toBeNull();
    const long = stateWith([paragraph('word '.repeat(60))]);
    const from = firstTextAt(long);
    const all = long.apply(long.tr.setSelection(TextSelection.create(long.doc, from, from + 250)));
    expect(getSearchSeed(all)).toBeNull();
  });
});
