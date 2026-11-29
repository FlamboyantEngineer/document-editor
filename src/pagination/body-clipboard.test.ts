import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { parseMarkup } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { heldEngine } from '../../test/pages-fixtures.js';
import { mount, pageCount, positionOf } from '../../test/projection-fixtures.js';
import { createClipboard } from '../engine/clipboard.js';
import { selectBody } from '../engine/editing-commands.js';
import { BASE_TEMPLATE, documentRegions } from '../model/index.js';
import { createPagesTextEngine } from './text-engine.js';

installEditorDom();
afterEach(() => document.body.replaceChildren());

function section(name: string, body: string, notes = ''): string {
  const region = (kind: string, html: string) =>
    `<div class="pm-page-${kind}" data-pm-page-${kind}="true">${html}</div>`;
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
      plugins: [createClipboard()],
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
        plugins: [createClipboard()],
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
          documentRegions(after, new Set(['content'])).map(({ node }) => node.textContent),
        ).toEqual(['', '']);
        expect(
          documentRegions(after, new Set(['header', 'footer'])).map(({ node }) => node.textContent),
        ).toEqual(['A header', 'A footer', 'B header', 'B footer']);
        expect(pages?.projection.layoutState()).not.toBe('failed');
      } finally {
        if (pages) pages.projection.destroy();
        else view.destroy();
      }
    },
  );
});
