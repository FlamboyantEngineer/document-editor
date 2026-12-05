import { EditorState } from 'prosemirror-state';
import { DecorationSet } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { documentSchema, parseMarkup } from '../../test/document-markup.js';
import { expectInstance, expectPresent } from '../../test/narrowing.js';
import { pagesVisited } from '../../test/page-visits.js';
import { splitBreaksPlugin } from './split-breaks.js';

const region = (name: string, inner = '') =>
  `<div class="pm-${name}" data-pm-${name}="true">${inner}</div>`;
const page = (content: string) =>
  `<div class="pm-page" data-pm-page="true">${region('page-header')}${region('page-content', content)}${region('page-footnotes')}${region('page-footer')}</div>`;
const section = (...pages: string[]) =>
  `<div class="pm-section" data-pm-section="true" data-section-name="Main">${pages.join('')}</div>`;

// The set of breaks the plugin keeps in a state.
function setOf(state: EditorState): DecorationSet {
  const kept: unknown = state.plugins[0]?.getState(state);
  return expectInstance(kept, DecorationSet);
}

// The breaks the plugin hides, by the text after each.
function hidden(markup: string): string[] {
  const doc = parseMarkup(markup);
  const state = EditorState.create({ schema: documentSchema, doc, plugins: [splitBreaksPlugin()] });
  return setOf(state)
    .find()
    .map((each) => {
      expect(doc.nodeAt(each.from)?.type.name).toBe('hard_break');
      return doc.textBetween(each.to, doc.resolve(each.to).end(), '', '|');
    });
}

const breaks = (set: DecorationSet) => set.find().map(({ from, to }) => [from, to]);

const column = (inner: string) =>
  `<div class="doc-layout-column" data-layout-column="">${inner}</div>`;

const columns = (part: number, ...inner: string[]) =>
  `<div class="doc-layout-section" data-layout-preset="halves" data-split-part-index="${part}">${inner.map(column).join('')}</div>`;

describe('split breaks', () => {
  it('DOCE-PAGINATION-3.6 hides the hard break a later fragment starts with', () => {
    const markup = section(
      page('<p data-id="p1" data-split-part-index="0">a<br>b</p>'),
      page('<p data-id="p1" data-split-part-index="1"><br>c<br>d</p><p data-id="p2"><br>e</p>'),
    );
    expect(hidden(markup)).toEqual(['c|d']);
  });

  it('DOCE-PAGINATION-3.6 keeps a break a whole paragraph or a first fragment starts with', () => {
    const markup = section(
      page('<p data-id="p1"><br>a</p>'),
      page('<p data-id="p2" data-split-part-index="0"><br>b</p>'),
    );
    expect(hidden(markup)).toEqual([]);
  });

  it('DOCE-PAGINATION-3.6 hides the break each column of a continued layout section starts with', () => {
    const markup = section(
      page(
        columns(
          0,
          '<p data-id="p1" data-split-part-index="0">a<br>b</p>',
          '<p data-id="p2" data-split-part-index="0">e<br>f</p>',
        ),
      ),
      page(
        columns(
          1,
          '<p data-id="p1" data-split-part-index="1"><br>c</p>',
          '<p data-id="p2" data-split-part-index="1"><br>g</p><p data-id="p3"><br>h</p>',
        ),
      ),
    );
    expect(hidden(markup)).toEqual(['c', 'g']);
  });

  it('DOCE-PAGINATION-11.6 reads only the page a typed letter changed', () => {
    const pages = Array.from({ length: 6 }, (_, index) =>
      page(
        `<p data-id="p${String(index)}" data-split-part-index="${String(index)}"><br>t${String(index)}</p>`,
      ),
    );
    const doc = parseMarkup(section(...pages));
    const plugin = splitBreaksPlugin();
    const state = EditorState.create({ schema: documentSchema, doc, plugins: [plugin] });
    let at = -1;
    doc.descendants((node, pos) => {
      if (node.isText && node.text === 't3') at = pos;
      return at < 0;
    });
    let typed = state;
    const visited = pagesVisited(() => {
      typed = state.apply(state.tr.insertText('x', at + 1));
    });
    expect(visited).toBe(1);
    const fresh = EditorState.create({
      schema: documentSchema,
      doc: typed.doc,
      plugins: [splitBreaksPlugin()],
    });
    expect(breaks(expectPresent(plugin.getState(typed)))).toEqual(breaks(setOf(fresh)));
    expect(breaks(expectPresent(plugin.getState(typed)))).toHaveLength(5);
  });
});
