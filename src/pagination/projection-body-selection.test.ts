import { GapCursor } from 'prosemirror-gapcursor';
import { Fragment, type Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { afterEach, describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { mount, positionOf } from '../../test/projection-fixtures.js';
import { isBodySelection } from '../engine/body-selection.js';
import { selectBody } from '../engine/editing-commands.js';
import { createEmptySectionRemoval } from '../engine/section-insertion.js';
import { isSectionTextSelection } from '../engine/section-text-selection.js';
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

describe('selections dragged across a section boundary', () => {
  function partialPages(reverse = false) {
    const doc = documentSchema.node('doc', null, [
      section('one', ['Start here', 'layout fills', 'one more page']),
      section('two', ['Remove me']),
      section('three', ['End here', 'Later']),
    ]);
    const state = EditorState.create({
      doc,
      plugins: [
        createEmptySectionRemoval({
          template: () => ({
            formatVersion: 1,
            id: 'partial',
            sections: [{ name: 'two', insertable: true }],
          }),
        }),
      ],
    });
    const mounted = mount({ state });
    const { projection } = mounted;
    const { view } = projection;
    view.focus();
    const start = view.domAtPos(positionOf(view.state.doc, 'Start here') + 5);
    const end = view.domAtPos(positionOf(view.state.doc, 'End here') + 3);
    const [anchor, head] = reverse ? [end, start] : [start, end];
    view.dom.ownerDocument
      .getSelection()
      ?.setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset);
    projection.run(() => false);
    return mounted;
  }

  it('DOCE-PAGINATION-7.11 protects a host-provided ordinary cross-section selection before a command', () => {
    const doc = documentSchema.node('doc', null, [
      section('one', ['Prefix here']),
      section('two', ['Until suffix']),
    ]);
    const raw = TextSelection.create(doc, positionOf(doc, ' here'), positionOf(doc, ' suffix'));
    const { projection } = mount({ state: EditorState.create({ doc, selection: raw }) });
    try {
      projection.run((state, dispatch) => {
        dispatch?.(state.tr.deleteSelection());
        return true;
      });
      expect(sectionsOf(projection.state.doc)).toEqual([
        ['one', 'one header', 'Prefix', 'one footer'],
        ['two', 'two header', ' suffix', 'two footer'],
      ]);
    } finally {
      projection.destroy();
    }
  });

  it.each([false, true])(
    'DOCE-PAGINATION-7.11 keeps a partial selection and its direction over page splits and refresh (backward %s)',
    (reverse) => {
      const { projection } = partialPages(reverse);
      try {
        const { view, map } = projection;
        const selected = projection.state.selection;
        expect(isSectionTextSelection(selected)).toBe(true);
        expect(selected.anchor > selected.head).toBe(reverse);
        expect(selected.ranges).toHaveLength(3);
        expect(view.state.selection.ranges.length).toBeGreaterThan(selected.ranges.length);
        expect(
          canonicalSelection(map, view.state.selection, projection.state.doc)?.eq(selected),
        ).toBe(true);
        expect(
          projectionSelection(map, selected, view.state.selection).eq(view.state.selection),
        ).toBe(true);
        projection.layout();
        expect(projection.state.selection.eq(selected)).toBe(true);
        expect(isSectionTextSelection(view.state.selection)).toBe(true);
      } finally {
        projection.destroy();
      }
    },
  );

  it.each(['horizontal_rule', 'page_break'])(
    'DOCE-PAGINATION-7.11 keeps an insertion point after a pasted %s when the pages redraw',
    (type) => {
      const { projection, drain } = partialPages();
      try {
        const atom = documentSchema.node(type);
        projection.run((state, dispatch) => {
          dispatch?.(state.tr.replaceSelection(new Slice(Fragment.from(atom), 0, 0)));
          return true;
        });
        drain();
        const canonical = projection.state.selection;
        const shown = projection.view.state.selection;
        expect(canonical.empty).toBe(true);
        expect(shown.empty).toBe(true);
        expect(canonicalSelection(projection.map, shown, projection.state.doc)?.eq(canonical)).toBe(
          true,
        );
        expect(canonical).toBeInstanceOf(GapCursor);
        expect(shown).toBeInstanceOf(GapCursor);
        expect(shown.$head.nodeBefore?.type.name).toBe(type);
        projection.run((state, dispatch) => {
          dispatch?.(state.tr.insertText('New'));
          return true;
        });
        drain();
        const firstBody = projection.state.doc.firstChild?.firstChild?.child(1);
        expect(firstBody?.children.map((node) => [node.type.name, node.textContent])).toEqual([
          ['paragraph', 'Start'],
          [type, ''],
          ['paragraph', 'New'],
        ]);
        expect(projection.state.doc.childCount).toBe(3);
      } finally {
        projection.destroy();
      }
    },
  );

  it.each(['typing', 'delete', 'composition'])(
    'DOCE-PAGINATION-7.11 DOCE-SECTIONS-2.7 preserves unselected text and optional sections on projected %s',
    (operation) => {
      const { projection, drain } = partialPages(true);
      try {
        const { view } = projection;
        if (operation === 'composition') {
          view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
          expect(view.composing).toBe(true);
          view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
        } else {
          const tr =
            operation === 'typing'
              ? view.state.tr.insertText('X')
              : view.state.tr.deleteSelection();
          view.dispatch(tr);
        }
        drain();
        const expected = [
          ['one', 'one header', operation === 'typing' ? 'StartX' : 'Start', 'one footer'],
          ['two', 'two header', '', 'two footer'],
          ['three', 'three header', ' hereLater', 'three footer'],
        ];
        expect(sectionsOf(projection.state.doc)).toEqual(expected);
        expect(sectionsOf(view.state.doc)).toEqual(expected);
        expect(projection.state.selection.empty).toBe(true);
        expect(projection.state.selection.head).toBe(
          positionOf(projection.state.doc, 'Start') + (operation === 'typing' ? 6 : 5),
        );
        expect(projection.stats().refused).toBe(0);
      } finally {
        projection.destroy();
      }
    },
  );
});
