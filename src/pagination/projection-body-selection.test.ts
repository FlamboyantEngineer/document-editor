import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { afterEach, describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { mount, positionOf } from '../../test/projection-fixtures.js';
import { isBodySelection } from '../engine/body-selection.js';
import { selectBody } from '../engine/editing-commands.js';
import { canonicalSelection, projectionSelection } from './selection-mirror.js';

function section(name: string, body: string[]): ProseMirrorNode {
  const paragraph = (text: string) =>
    documentSchema.node('paragraph', null, documentSchema.text(text));
  const page = documentSchema.node('page', null, [
    documentSchema.node('page_header', null, paragraph(`${name} header`)),
    documentSchema.node('page_content', null, body.map(paragraph)),
    documentSchema.node('page_footnotes'),
    documentSchema.node('page_footer', null, paragraph(`${name} footer`)),
  ]);
  return documentSchema.node('page_section', { sectionName: name }, page);
}

function selectedPages() {
  const doc = documentSchema.node('doc', null, [
    section('one', ['First', 'Second', 'Third']),
    section('two', ['Last']),
  ]);
  const selection = TextSelection.create(doc, positionOf(doc, 'First'));
  const mounted = mount({ state: EditorState.create({ doc, selection }) });
  expect(mounted.projection.run(selectBody)).toBe(true);
  return mounted;
}

function sectionsOf(doc: ProseMirrorNode) {
  return doc.children.map((part) => {
    const page = part.child(0);
    return [
      part.attrs.sectionName,
      page.child(0).textContent,
      part.children.map((shown) => shown.child(1).textContent).join(''),
      page.lastChild?.textContent,
    ];
  });
}

afterEach(() => document.body.replaceChildren());

describe('selecting the bodies of projected pages', () => {
  it('DOCE-PAGINATION-7.11 keeps all bodies selected through a page split, focus and a fresh layout, up to the next click', () => {
    const { projection } = selectedPages();
    try {
      const { view } = projection;
      const canonical = projection.state.selection;
      expect(isBodySelection(canonical)).toBe(true);
      expect(canonical.ranges).toHaveLength(2);
      const drawn = view.state.selection;
      expect(drawn.ranges.length).toBeGreaterThan(canonical.ranges.length);
      expect(projectionSelection(projection.map, canonical, drawn).eq(drawn)).toBe(true);
      expect(canonicalSelection(projection.map, drawn, projection.state.doc)?.eq(canonical)).toBe(
        true,
      );
      const marks = Array.from(view.dom.querySelectorAll('[data-body-selected]'));
      expect(marks).toHaveLength(drawn.ranges.length);
      expect(marks.map((node) => node.textContent).join('')).toBe('FirstSecondThirdLast');
      view.focus();
      projection.layout();
      expect(isBodySelection(view.state.selection)).toBe(true);
      expect(projection.state.selection.eq(canonical)).toBe(true);
      const caret = positionOf(view.state.doc, 'Third');
      const clicked = view.domAtPos(caret);
      view.dom.ownerDocument.getSelection()?.collapse(clicked.node, clicked.offset);
      // The browser moved the caret before it reported selectionchange. The next action sees it.
      projection.run(() => false);
      expect(projection.state.selection.empty).toBe(true);
      expect(projection.state.selection.head).toBe(positionOf(projection.state.doc, 'Third'));
      expect(view.dom.querySelector('[data-body-selected]')).toBeNull();
    } finally {
      projection.destroy();
    }
  });

  it('DOCE-PAGINATION-7.11 begins composition in the first body while preserving the other regions', () => {
    const { projection } = selectedPages();
    try {
      const { view } = projection;
      view.focus();
      view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      expect(view.composing).toBe(true);
      expect(projection.state.selection.empty).toBe(true);
      expect(sectionsOf(projection.state.doc)).toEqual([
        ['one', 'one header', '', 'one footer'],
        ['two', 'two header', '', 'two footer'],
      ]);
      const start = projection.state.selection.$from;
      expect(start.parent.type.name).toBe('paragraph');
      expect(start.node(1).attrs.sectionName).toBe('one');
      view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'あ' }));
    } finally {
      projection.destroy();
    }
  });

  it.each([
    ['ArrowLeft', 'ltr', 'First', false],
    ['ArrowRight', 'ltr', 'Last', true],
    ['ArrowLeft', 'rtl', 'Last', true],
    ['ArrowRight', 'rtl', 'First', false],
  ] as const)(
    'DOCE-PAGINATION-7.11 collapses %s at the outer body edge in %s',
    (key, direction, text, end) => {
      const { projection } = selectedPages();
      try {
        const { view } = projection;
        view.dom.style.direction = direction;
        view.dom.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        );
        expect(projection.state.selection.empty).toBe(true);
        expect(projection.state.selection.head).toBe(
          positionOf(projection.state.doc, text) + (end ? text.length : 0),
        );
      } finally {
        projection.destroy();
      }
    },
  );

  it.each(['typing', 'soft keyboard', 'Backspace', 'Delete', 'cut'])(
    'DOCE-PAGINATION-7.11 preserves every section and region on projected %s',
    (action) => {
      const { projection, drain } = selectedPages();
      try {
        const { view } = projection;
        if (action === 'typing') {
          const typed = new KeyboardEvent('keypress', {
            charCode: 90,
            bubbles: true,
            cancelable: true,
          });
          view.dom.dispatchEvent(typed);
          expect(typed.defaultPrevented).toBe(true);
        } else if (action === 'soft keyboard') {
          const input = new InputEvent('beforeinput', {
            inputType: 'insertText',
            data: 'Z',
            bubbles: true,
            cancelable: true,
          });
          view.dom.dispatchEvent(input);
          expect(input.defaultPrevented).toBe(true);
        } else if (action === 'cut') {
          view.dispatch(view.state.tr.deleteSelection().setMeta('uiEvent', 'cut'));
        } else {
          const key = new KeyboardEvent('keydown', {
            key: action,
            bubbles: true,
            cancelable: true,
          });
          view.dom.dispatchEvent(key);
          expect(key.defaultPrevented).toBe(true);
        }
        drain();
        const expected = [
          [
            'one',
            'one header',
            ['typing', 'soft keyboard'].includes(action) ? 'Z' : '',
            'one footer',
          ],
          ['two', 'two header', '', 'two footer'],
        ];
        expect(sectionsOf(projection.state.doc)).toEqual(expected);
        expect(sectionsOf(view.state.doc)).toEqual(expected);
        expect(projection.state.selection.empty).toBe(true);
        expect(projection.stats().refused).toBe(0);
      } finally {
        projection.destroy();
      }
    },
  );
});
