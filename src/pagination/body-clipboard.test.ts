import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema, parseMarkup, writeMarkup } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { heldEngine } from '../../test/pages-fixtures.js';
import { mount, pageCount, positionOf } from '../../test/projection-fixtures.js';
import { bodySelectionView } from '../engine/body-selection-view.js';
import { createClipboard } from '../engine/clipboard.js';
import { selectBody } from '../engine/editing-commands.js';
import { BASE_TEMPLATE, listDocumentRegions } from '../model/index.js';
import { createPagesTextEngine } from './text-engine.js';

installEditorDom();
afterEach(() => document.body.replaceChildren());
const region = (kind: string, html: string) =>
  `<div class="pm-page-${kind}" data-pm-page-${kind}="true">${html}</div>`;

function section(name: string, body: string, notes = ''): string {
  return (
    `<div class="pm-section" data-section-name="${name}"><div class="pm-page">` +
    region('header', `<p>${name} header</p>`) +
    region('content', body) +
    region('footnotes', notes) +
    region('footer', `<p>${name} footer</p>`) +
    '</div></div>'
  );
}

function bodyDocument() {
  const list =
    '<ol start="3"><li><p><strong>First</strong></p><ul><li><p>Detail</p></li></ul></li></ol>';
  const ref = '<sup data-footnote-id="n1"></sup>';
  const note = '<p class="pm-footnote-entry" data-footnote-id="n1">Note text</p>';
  return parseMarkup(
    section('A', list + `<p>Middle${ref}</p><p></p><p>Last</p>`, note) +
      section('B', '<p><em>Following</em></p>'),
  );
}

// Capture the MIME payloads ProseMirror writes for a native copy or cut.
function nativeClipboard(view: EditorView, type: 'copy' | 'cut') {
  const data = new Map<string, string>();
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    clipboardData: {
      clearData: () => data.clear(),
      setData: (mime: string, value: string) => data.set(mime, value),
    },
  });
  view.dom.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  return data;
}

it('DOCE-PAGINATION-7.11 cuts across fragments of one paragraph without changing other text', () => {
  installFakeCanvas();
  const selected = 'This paragraph runs over several pages. '.repeat(50);
  const doc = parseMarkup(section('A', `<p>Prefix <strong>${selected}</strong>Suffix</p>`));
  const state = EditorState.create({ doc, plugins: [createClipboard(documentSchema)] });
  const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
  const { projection, drain } = mount({ state, textEngine: heldEngine(engine), pageHeight: 160 });
  try {
    const { view } = projection;
    expect(pageCount(view.state.doc)).toBeGreaterThan(1);
    selectBetween(view, 'This', 'Suffix');
    const copied = nativeClipboard(view, 'cut');
    expect(copied.get('text/plain')).toBe(selected);
    drain();
    const { doc: result, selection } = projection.state;
    expect(
      listDocumentRegions(result, new Set(['content'])).map(({ node }) => node.textContent),
    ).toEqual(['Prefix Suffix']);
    expect(selection.from).toBe(positionOf(result, 'Suffix'));
    expect(selection.empty).toBe(true);
  } finally {
    projection.destroy();
    engine.destroy();
  }
});

describe('the clipboard for Select All in the document body', () => {
  it('DOCE-PAGINATION-7.11 rejoins an authored paragraph split across projected bodies before copying it', () => {
    installFakeCanvas();
    const long = 'The first section runs over several pages. '.repeat(35).trim();
    const doc = parseMarkup(
      section('A', `<p><strong>${long}</strong></p>`) + section('B', '<p>Second section</p>'),
    );
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, positionOf(doc, 'first')),
      plugins: [createClipboard(documentSchema)],
    });
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const { projection } = mount({ state, textEngine: heldEngine(engine), pageHeight: 160 });
    try {
      expect(pageCount(projection.view.state.doc)).toBeGreaterThan(1);
      expect(projection.run(selectBody)).toBe(true);
      const copied = nativeClipboard(projection.view, 'copy');
      expect(copied.get('text/plain')).toBe(`${long}\nSecond section`);
      const html = document.createElement('div');
      html.innerHTML = copied.get('text/html') ?? '';
      expect(html.querySelectorAll('p')).toHaveLength(2);
      expect(html.querySelector('strong')?.textContent).toBe(long);
    } finally {
      projection.destroy();
      engine.destroy();
    }
  });

  it.each(['canonical', 'pages'])(
    'DOCE-EDITING-5.4 DOCE-PAGINATION-7.11 copies and cuts body blocks in order on the %s view',
    (surface) => {
      const doc = bodyDocument();
      const state = EditorState.create({
        doc,
        selection: TextSelection.create(doc, positionOf(doc, 'First')),
        plugins: [createClipboard(documentSchema)],
      });
      const pages = surface === 'pages' ? mount({ state }) : null;
      const view = pages?.projection.view ?? new EditorView(document.body, { state });
      try {
        if (pages) {
          expect(pageCount(view.state.doc)).toBeGreaterThan(1);
          expect(pages.projection.run(selectBody)).toBe(true);
        } else {
          expect(selectBody(view.state, view.dispatch)).toBe(true);
        }
        const copied = nativeClipboard(view, 'copy');
        expect(copied.get('text/plain')).toBe('3. First\n\t• Detail\nMiddle\n\nLast\nFollowing');
        const html = document.createElement('div');
        html.innerHTML = copied.get('text/html') ?? '';
        expect(Array.from(html.children, (child) => child.tagName)).toEqual([
          'OL',
          'P',
          'P',
          'P',
          'P',
        ]);
        expect(html.querySelector('ol[start="3"] > li > p > strong')?.textContent).toBe('First');
        expect(html.querySelector('li > ul > li')?.textContent).toBe('Detail');
        expect(html.querySelector('sup[data-footnote-id="n1"]')).not.toBeNull();
        expect(html.querySelector('em')?.textContent).toBe('Following');
        expect(html).toHaveTextContent(/^FirstDetailMiddleLastFollowing$/);

        expect(nativeClipboard(view, 'cut')).toEqual(copied);
        pages?.drain();
        const after = pages?.projection.state.doc ?? view.state.doc;
        expect(after.childCount).toBe(2);
        expect(
          listDocumentRegions(after, new Set(['content'])).map(({ node }) => node.textContent),
        ).toEqual(['', '']);
        expect(
          listDocumentRegions(after, new Set(['header', 'footer'])).map(
            ({ node }) => node.textContent,
          ),
        ).toEqual(['A header', 'A footer', 'B header', 'B footer']);
        expect(pages?.projection.layoutState()).not.toBe('failed');
      } finally {
        if (pages) pages.projection.destroy();
        else view.destroy();
      }
    },
  );
});

// The left edge is in a numbered item. The right edge is in a differently marked quote.
function partialDocument() {
  return parseMarkup(
    section(
      'A',
      '<ol start="4"><li><p><strong>Prefix</strong><em>selected</em></p></li><li><p>Remaining item</p></li></ol>',
    ) +
      section('B', '<p>Middle body</p>') +
      section(
        'C',
        '<blockquote><p><em>partial</em><strong>Suffix</strong></p></blockquote><p>After quote</p>',
      ),
  );
}

function selectBetween(view: EditorView, from: string, to: string) {
  const { doc } = view.state;
  const anchor = doc.resolve(positionOf(doc, from));
  const head = doc.resolve(positionOf(doc, to));
  const selection =
    view.someProp('createSelectionBetween', (create) => create(view, anchor, head)) ??
    TextSelection.between(anchor, head);
  view.dispatch(view.state.tr.setSelection(selection));
}

function nativePaste(view: EditorView, format: 'text/html' | 'text/plain', value: string) {
  const event = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
    clipboardData: { getData: (mime: string) => (mime === format ? value : ''), files: [] },
  });
  view.dom.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
}

describe('a clipboard range inside one list', () => {
  it.each(['Web', 'Pages'])(
    'DOCE-EDITING-5.4 copies the same ordinal to plain text and HTML from later items in %s',
    (surface) => {
      const doc = parseMarkup(
        section('A', '<ol start="4"><li>Earlier</li><li>Chosen</li><li>Last</li></ol>'),
      );
      const state = EditorState.create({ doc, plugins: [createClipboard(documentSchema)] });
      const pages = surface === 'Pages' ? mount({ state }) : null;
      const view = pages?.projection.view ?? new EditorView(document.body, { state });
      try {
        selectBetween(view, 'Chosen', 'st');
        const data = nativeClipboard(view, 'copy');
        expect(data.get('text/plain')).toBe('5. Chosen\n6. La');
        const html = document.createElement('div');
        html.innerHTML = data.get('text/html') ?? '';
        expect(html.querySelector('ol')?.start).toBe(5);
      } finally {
        if (pages) pages.projection.destroy();
        else view.destroy();
      }
    },
  );
});

describe('a clipboard range with partial list and quote edges in separate sections', () => {
  it.each([
    { start: 4, paged: false },
    { start: 0, paged: true },
  ])(
    'DOCE-EDITING-5.4 keeps ordered list markers when copying from nested items (start $start)',
    ({ start, paged }) => {
      const doc = parseMarkup(
        section(
          'A',
          `<ol start="${String(start)}"><li>Skip outer</li><li><p>Skip</p><ol start="7"><li>Skip inner</li><li>Chosen</li></ol></li><li>Next</li></ol><ol start="21"><li>Restart</li></ol>`,
        ) + section('B', '<p>LastStop</p>'),
      );
      const state = EditorState.create({ doc, plugins: [createClipboard(documentSchema)] });
      const pages = paged ? mount({ state }) : null;
      const view = pages?.projection.view ?? new EditorView(document.body, { state });
      try {
        selectBetween(view, paged ? 'Stop' : 'Chosen', paged ? 'Chosen' : 'Stop');
        const data = nativeClipboard(view, 'copy');
        expect(data.get('text/plain')).toBe(
          `\t8. Chosen\n${String(start + 2)}. Next\n21. Restart\nLast`,
        );
        const html = document.createElement('div');
        html.innerHTML = data.get('text/html') ?? '';
        expect(Array.from(html.querySelectorAll('ol'), (list) => list.start)).toEqual([
          start + 1,
          8,
          21,
        ]);
      } finally {
        if (pages) pages.projection.destroy();
        else view.destroy();
      }
    },
  );

  for (const surface of ['Web', 'Pages']) {
    it.each(['cut', 'rich paste', 'plain paste'])(
      `DOCE-EDITING-5.4 DOCE-PAGINATION-7.11 keeps both marked ends in their sections after %s in ${surface}`,
      (action) => {
        const state = EditorState.create({
          doc: partialDocument(),
          plugins: [bodySelectionView(), createClipboard(documentSchema)],
        });
        const pages = surface === 'Pages' ? mount({ state }) : null;
        const view = pages?.projection.view ?? new EditorView(document.body, { state });
        try {
          selectBetween(view, 'Suffix', 'selected');
          if (action === 'cut') {
            const data = nativeClipboard(view, 'cut');
            expect(data.get('text/plain')).toBe(
              'selected\n5. Remaining item\nMiddle body\npartial',
            );
            const html = document.createElement('div');
            html.innerHTML = data.get('text/html') ?? '';
            expect(html.querySelector('ol[start="4"] em')?.textContent).toBe('selected');
            expect(html.querySelector('blockquote em')?.textContent).toBe('partial');
            expect(html).toHaveTextContent(/^selectedRemaining itemMiddle bodypartial$/);
          } else if (action === 'rich paste') {
            nativePaste(view, 'text/html', '<p><em>First</em></p><h2>Title</h2><p><u>Last</u></p>');
          } else {
            nativePaste(view, 'text/plain', 'First\nTitle\nLast');
          }
          pages?.drain();
          const doc = pages?.projection.state.doc ?? view.state.doc;
          expect(doc.children.map((part) => part.attrs)).toMatchObject([
            { sectionName: 'A' },
            { sectionName: 'B' },
            { sectionName: 'C' },
          ]);
          const [first, middle, last] = listDocumentRegions(doc, new Set(['content'])).map(
            ({ node }) => {
              const content = document.createElement('div');
              content.innerHTML = writeMarkup(node);
              return content;
            },
          );
          expect(first?.textContent).toBe(action === 'cut' ? 'Prefix' : 'PrefixFirstTitleLast');
          expect(first?.querySelector('ol[start="4"] > li:first-child strong')).toHaveTextContent(
            'Prefix',
          );
          if (action === 'cut') expect(first?.querySelectorAll('li')).toHaveLength(1);
          expect(middle?.children).toHaveLength(1);
          expect(middle?.querySelector('p')).toBeEmptyDOMElement();
          expect(last?.textContent).toBe('SuffixAfter quote');
          expect(last?.querySelector('blockquote p strong')).toHaveTextContent('Suffix');
          if (action === 'rich paste') {
            expect(first?.querySelector('em')).toHaveTextContent('First');
            expect(first?.querySelector('h2')).toHaveTextContent('Title');
            expect(first?.querySelector('u')).toHaveTextContent('Last');
          }
        } finally {
          if (pages) pages.projection.destroy();
          else view.destroy();
        }
      },
    );
  }
});
