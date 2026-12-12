import type { Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { type EditorState, Plugin, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { clipboardEvent } from '../../test/clipboard-events.js';
import { documentSchema } from '../../test/document-markup.js';
import {
  canonicalState,
  mount,
  pageCount,
  positionOf,
  textOf,
} from '../../test/projection-fixtures.js';
import { createClipboard } from '../engine/clipboard.js';
import { OWN_COPY_ATTR } from '../engine/clipboard-fit.js';
import { createReferences } from '../engine/references.js';
import { BASE_TEMPLATE } from '../model/index.js';

const citationTemplate = () => ({
  ...BASE_TEMPLATE,
  references: { formats: { 'external-document': '[{{doc.numbering}}]' } },
});

// A canonical state whose page header and footer hold text, as a template's do.
function withChrome(state: EditorState): EditorState {
  const tr = state.tr;
  const fill = (name: string, text: string) => {
    tr.doc.descendants((node, pos) => {
      if (node.type.name !== name) return node.type.name !== 'page_content';
      tr.insert(pos + 1, documentSchema.node('paragraph', null, [documentSchema.text(text)]));
      return false;
    });
  };
  fill('page_footer', 'Foot');
  fill('page_header', 'Head');
  return state.apply(tr.setMeta('addToHistory', false));
}

// Selects from one text to the end of another on the pages, as a drag across them does.
function selectOnPages(view: EditorView, from: string, to: string) {
  const { doc } = view.state;
  const anchor = positionOf(doc, from);
  const head = positionOf(doc, to) + to.length;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, anchor, head)));
}

function typesIn(slice: Slice): Set<string> {
  const names = new Set<string>();
  slice.content.descendants((node) => {
    names.add(node.type.name);
  });
  return names;
}

const pagesIn = (doc: ProseMirrorNode) => {
  let pages = 0;
  doc.descendants((node) => {
    if (node.type.name === 'page') pages += 1;
    return node.type.name === 'doc' || node.type.name === 'page_section';
  });
  return pages;
};

afterEach(() => {
  document.body.replaceChildren();
});

describe('the clipboard on the pages', () => {
  it('DOCE-PAGINATION-7.11 copies the canonical content of a selection that crosses a page break', () => {
    const { projection } = mount({ state: withChrome(canonicalState()) });
    const { view } = projection;
    expect(pageCount(view.state.doc)).toBe(3);
    selectOnPages(view, 'two', 'Gamma');
    const copied = view.serializeForClipboard(view.state.selection.content());
    expect(copied.text).toBe('two\n\nGamma');
    expect(pagesIn(copied.slice.content.firstChild ?? view.state.doc)).toBeLessThan(2);
    expect(typesIn(copied.slice).has('page_footer')).toBe(false);
    expect(copied.dom.querySelectorAll('p')).toHaveLength(2);
  });

  it('DOCE-PAGINATION-7.11 cuts text across a page break once and leaves a caret at the join', () => {
    const { projection, drain } = mount({
      state: withChrome(canonicalState([createClipboard(documentSchema)])),
    });
    const { view } = projection;
    selectOnPages(view, 'two', 'Gamma');
    const event = clipboardEvent('cut');
    view.dom.dispatchEvent(event);
    drain();
    expect(event.clipboardData?.getData('text/plain')).toBe('two\nGamma');
    expect(textOf(projection.state.doc)).toContain('Beta  three');
    expect(projection.state.selection.from).toBe(positionOf(projection.state.doc, 'Beta') + 5);
    expect(projection.state.selection.empty).toBe(true);
  });

  it('DOCE-PAGINATION-7.11 ignores an empty clipboard over a selection across pages', () => {
    const { projection, drain } = mount();
    const { view } = projection;
    selectOnPages(view, 'two', 'Gamma');
    const { doc, selection } = projection.state;
    view.dom.dispatchEvent(clipboardEvent('paste'));
    drain();
    expect(projection.state.doc.eq(doc)).toBe(true);
    expect(projection.state.selection.eq(selection)).toBe(true);
  });

  it('DOCE-PAGINATION-7.15 pastes lines across pages without requiring a clipboard plugin', () => {
    const { projection, drain } = mount();
    const { view } = projection;
    selectOnPages(view, 'two', 'Gamma');
    view.pasteText('New\r\n\r\nNext', clipboardEvent());
    drain();
    const { doc, selection } = projection.state;
    expect(doc.textBetween(0, doc.content.size, '|')).toContain('Beta New||Next three');
    expect(selection.from).toBe(positionOf(doc, 'Next') + 4);
    expect(selection.empty).toBe(true);
  });

  it('DOCE-PAGINATION-7.15 DOCE-REFERENCES-1.10 formats a citation pasted onto a later page', () => {
    const state = canonicalState([
      createClipboard(documentSchema),
      createReferences({ template: citationTemplate }),
    ]);
    const { projection, drain } = mount({ state });
    const { view } = projection;
    const baseline = {
      version: 1,
      documentId: 'doc-7',
      numbering: 'PWR-100',
      title: 'Power interface',
      revision: { majorRevision: 'B', minorRevision: null },
      revisionLabel: 'Rev B',
      target: null,
      defaultLabel: 'PWR-100',
    };
    selectOnPages(view, 'five', 'five');
    view.pasteHTML(
      `<p><span data-reference="true" data-ref-type="external-document" data-reference-baseline='${JSON.stringify(baseline)}'>stale</span></p>`,
      clipboardEvent(),
    );
    drain();
    expect(textOf(projection.state.doc)).toContain('Epsilon [PWR-100]');
    expect(textOf(view.state.doc)).toContain('Epsilon [PWR-100]');
  });

  it('DOCE-PAGINATION-7.11 pastes what was copied across a page break into one page a section', () => {
    const { projection, drain } = mount({ state: withChrome(canonicalState()) });
    const { view } = projection;
    selectOnPages(view, 'two', 'Gamma');
    const { dom } = view.serializeForClipboard(view.state.selection.content());
    const end = positionOf(view.state.doc, 'five') + 'five'.length;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    // jsdom has no ClipboardEvent, and a paste reads none of the event here.
    view.pasteHTML(dom.innerHTML, clipboardEvent());
    drain();
    expect(pageCount(projection.state.doc)).toBe(1);
    expect(textOf(projection.state.doc)).toContain('Epsilon fivetwo');
    expect(textOf(projection.state.doc).match(/Head|Foot/g)).toHaveLength(2);
    expect(projection.layoutState()).not.toBe('failed');
  });

  it('DOCE-PAGINATION-7.11 takes a pasted slice that holds pages as the blocks of their content', () => {
    const { projection, drain } = mount({ state: withChrome(canonicalState()) });
    const { view } = projection;
    const from = positionOf(view.state.doc, 'two');
    const to = positionOf(view.state.doc, 'Gamma') + 'Gamma'.length;
    // What another view of pages, or an older copy, put on the clipboard.
    let slice = view.state.doc.slice(from, to, true);
    expect(pagesIn(slice.content.firstChild ?? view.state.doc)).toBe(2);
    view.someProp('transformPasted', (transform) => {
      slice = transform(slice, view, false);
    });
    const end = positionOf(view.state.doc, 'five') + 'five'.length;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    const pasted = view.someProp('handlePaste', (handle) => handle(view, clipboardEvent(), slice));
    drain();
    expect(pasted).toBe(true);
    expect(pageCount(projection.state.doc)).toBe(1);
    expect(textOf(projection.state.doc).match(/Head|Foot/g)).toHaveLength(2);
    expect(projection.layoutState()).not.toBe('failed');
  });

  it('DOCE-PAGINATION-7.15 has the canonical plugins transform what is copied and write its text', () => {
    const seen: { slice: Slice; state: EditorState }[] = [];
    const clipboard = new Plugin({
      props: {
        transformCopied(slice, view) {
          seen.push({ slice, state: view.state });
          return slice;
        },
        clipboardTextSerializer: (slice, view) =>
          slice.eq(view.state.selection.content()) ? 'the canonical text' : '',
      },
    });
    const { projection } = mount({ state: canonicalState([clipboard]) });
    const { view } = projection;
    selectOnPages(view, 'two', 'Gamma');
    const copied = view.serializeForClipboard(view.state.selection.content());
    expect(copied.text).toBe('the canonical text');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.state).toBe(projection.state);
    expect(seen[0]?.slice.eq(projection.state.selection.content())).toBe(true);
  });

  it('DOCE-PAGINATION-7.15 DOCE-EDITING-5.7 copies and parses with the canonical clipboard serializer and parser', () => {
    const { projection, drain } = mount({
      state: canonicalState([createClipboard(documentSchema)]),
    });
    const { view } = projection;
    selectOnPages(view, 'two', 'Gamma');
    const { dom } = view.serializeForClipboard(view.state.selection.content());
    expect(dom.querySelector(`[${OWN_COPY_ATTR}]`)).not.toBeNull();
    const end = positionOf(view.state.doc, 'five') + 'five'.length;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    // A list item that starts with a list, which the parser gives its empty paragraph.
    view.pasteHTML(
      '<ul data-pm-slice="0 0 []"><li><ul><li><p>nested</p></li></ul></li></ul>',
      clipboardEvent(),
    );
    drain();
    projection.state.doc.check();
    expect(textOf(projection.state.doc)).toContain('nested');
  });
});
