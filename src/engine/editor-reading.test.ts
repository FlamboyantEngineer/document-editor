import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { documentSchema, parseMarkup } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { createClipboard } from './clipboard.js';
import { createEditorReading, type ReadingMarkup } from './editor-reading.js';
import {
  createSearch,
  getSearchSeed,
  replaceAllMatches,
  replaceMatch,
  searchState,
  selectNextMatch,
  selectPreviousMatch,
  setSearch,
} from './search.js';
import { listSearchResults } from './search-results.js';

installEditorDom();
const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

function editor(markup: ReadingMarkup) {
  const doc = parseMarkup(
    '<p>Log keeps <del data-au="grace" data-id="aaaa1111">every</del>' +
      '<ins data-au="grace" data-id="bbbb1111">each</ins> report</p>',
  );
  const start = TextSelection.atStart(doc).from;
  const selection = TextSelection.create(doc, start, start + doc.textContent.length);
  const current = { markup };
  const plugins = [
    createEditorReading(() => current.markup),
    createSearch(),
    createClipboard(documentSchema),
  ];
  const state = EditorState.create({ doc, selection, plugins });
  const view = new EditorView(document.createElement('div'), { state });
  views.push(view);
  return { view, current, start };
}

describe('reading revisions', () => {
  it.each([
    ['all', 'everyeach'],
    ['original', 'every'],
    ['simple', 'each'],
    ['final', 'each'],
  ] as const)(
    'DOCE-EDITING-5.4 DOCE-SEARCH-1.1 copies text and HTML and seeds a query in %s',
    (markup, word) => {
      const { view } = editor(markup);
      const { dom, text } = view.serializeForClipboard(view.state.selection.content());
      const expected = 'Log keeps ' + word + ' report';
      expect(dom).toMatchObject({ textContent: expected });
      expect(text).toBe(expected);
      expect(getSearchSeed(view.state)).toBe(expected);
      expect(dom.querySelectorAll('ins,del')).toHaveLength(markup === 'all' ? 2 : 0);
    },
  );

  it('DOCE-EDITING-5.4 starts inside a surviving changed word', () => {
    const { view, start } = editor('final');
    const at = start + 'Log keeps everyea'.length;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at, at + 9)));
    const { dom, text } = view.serializeForClipboard(view.state.selection.content());
    expect(text).toBe('ch report');
    expect(dom).toMatchObject({ textContent: text });
  });

  it('DOCE-SEARCH-1.3 DOCE-SEARCH-1.4 navigates a gap and leaves both revisions intact', () => {
    const { view, current, start } = editor('final');
    setSearch('keeps each')(view.state, view.dispatch);
    expect(listSearchResults(view.state)).toMatchObject([
      { source: 'Log keeps each report', start: 4, end: 14, replaceable: false },
    ]);
    const parts = [
      { from: start + 4, to: start + 10 },
      { from: start + 15, to: start + 19 },
    ];
    expect(searchState(view.state)?.matches[0]?.parts).toEqual(parts);
    expect(searchState(view.state)?.decorations.find()).toMatchObject(parts);
    expect(selectNextMatch(view.state, view.dispatch)).toBe(true);
    expect(selectPreviousMatch(view.state, view.dispatch)).toBe(true);
    expect(replaceMatch('Sunday')(view.state, view.dispatch)).toBe(false);
    expect(replaceAllMatches('Sunday')(view.state, view.dispatch)).toBe(false);
    setSearch('every')(view.state, view.dispatch);
    expect(listSearchResults(view.state)).toEqual([]);
    expect(replaceMatch('Sunday')(view.state, view.dispatch)).toBe(false);
    current.markup = 'original';
    view.dispatch(view.state.tr.setMeta('addToHistory', false));
    expect(listSearchResults(view.state)).toMatchObject([
      { source: 'Log keeps every report', replaceable: true },
    ]);
    expect(replaceMatch('Sunday')(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc).toMatchObject({ textContent: 'Log keeps Sundayeach report' });
  });

  it('DOCE-SEARCH-1.7 lets an integration explicitly search the stored text', () => {
    const { view } = editor('final');
    setSearch('every', { model: true })(view.state, view.dispatch);
    expect(listSearchResults(view.state)).toMatchObject([{ source: 'Log keeps everyeach report' }]);
  });
});
