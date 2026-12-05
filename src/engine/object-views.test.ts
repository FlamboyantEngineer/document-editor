import { userEvent } from '@testing-library/user-event';
import { type Node as ProseMirrorNode, Schema } from 'prosemirror-model';
import { EditorState, NodeSelection, Plugin } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { documentSchema, findNode } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { appendElement } from '../../test/elements.js';
import { BASE_TEMPLATE, readDocumentFile, type TemplateFile } from '../model/index.js';
import { createCodeFigure } from '../model/schema/caption-content.js';
import type { JsonValue } from '../utils/value-guards.js';
import { createDocumentEditing } from './document-editing.js';
import { createObjectViews } from './object-views.js';

installEditorDom();

let view: EditorView | null = null;

// Whether the view's plugins keep typed text from replacing the selection.
const keepsSelection = (shown: EditorView) =>
  Boolean(
    shown.someProp('handleTextInput', (handle) =>
      handle(
        shown,
        shown.state.selection.from,
        shown.state.selection.to,
        'y',
        () => shown.state.tr,
      ),
    ),
  );

afterEach(() => {
  view?.destroy();
  view = null;
});

// A view of the document, focused, with the object at a position selected.
function viewSelecting(state: EditorState, pos: number, plugins: Plugin[] = []): EditorView {
  const place = document.createElement('div');
  document.body.append(place);
  const selected = EditorState.create({
    doc: state.doc,
    plugins: [createObjectViews(), ...plugins],
  });
  view = new EditorView(place, {
    state: selected.apply(selected.tr.setSelection(NodeSelection.create(selected.doc, pos))),
  });
  view.focus();
  return view;
}

const { nodes } = documentSchema;

describe('typing over a selected object', () => {
  it('DOCE-OBJECTS-1.2 leaves selected linked code when the writer types', async () => {
    const user = userEvent.setup();
    const linked = nodes.linked_code_block?.create({ url: 'https://example.com/a.ts', code: 'a' });
    const paragraph = nodes.paragraph?.create(null, documentSchema.text('After'));
    if (!linked || !paragraph) throw new Error('The schema has linked code and paragraphs');
    const doc = documentSchema.topNodeType.createAndFill(null, [linked, paragraph]);
    if (!doc) throw new Error('The document is valid');
    const shown = viewSelecting(EditorState.create({ doc }), 0);
    await user.keyboard('x');
    expect(findNode(shown.state.doc, 'linked_code_block')).toBeDefined();
    const { doc: typed } = shown.state;
    expect(typed.textBetween(0, typed.content.size)).toBe('After');
  });

  it('DOCE-OBJECTS-1.2 lets typing replace a selected inline object, and a block whose type replaces on typing', () => {
    const math = nodes.math_inline?.create(null, documentSchema.text('x^2'));
    const paragraph = math && nodes.paragraph?.create(null, [documentSchema.text('Is '), math]);
    const doc = paragraph && documentSchema.topNodeType.createAndFill(null, [paragraph]);
    if (!doc) throw new Error('The document is valid');
    expect(keepsSelection(viewSelecting(EditorState.create({ doc }), 4))).toBe(false);
    view?.destroy();

    const schema = new Schema({
      nodes: {
        doc: { content: 'block+' },
        paragraph: { group: 'block', content: 'text*', toDOM: () => ['p', 0] },
        marker: { group: 'block', atom: true, replaceOnType: true, toDOM: () => ['hr'] },
        text: {},
      },
    });
    const marked = schema.node('doc', null, [schema.node('marker'), schema.node('paragraph')]);
    expect(keepsSelection(viewSelecting(EditorState.create({ doc: marked }), 0))).toBe(false);
  });
});

// The numbers a code element's gutter shows, and the line text each copies.
const gutterLines = (element: Element | null | undefined) =>
  [...(element?.querySelectorAll('.de-code-gutter__line') ?? [])].map((line) => [
    line.querySelector('.de-code-gutter__number')?.textContent,
    line.querySelector('.de-code-gutter__text')?.textContent,
  ]);

// A code block in the node holding it after its empty caption.
const held = (code: ProseMirrorNode) => createCodeFigure(documentSchema, code) ?? code;

describe('line numbers', () => {
  it('DOCE-OBJECTS-3.1 numbers authored code from its first line once the view is built, and a new line at once', () => {
    const code = nodes.code_block?.create(null, documentSchema.text('let a = 1;\nlet b = 2;'));
    const later = nodes.code_block?.create(
      { codeBlockContinued: true, codeLineStart: 99 },
      documentSchema.text('x\ny'),
    );
    if (!code || !later) throw new Error('The schema has code blocks');
    const doc = documentSchema.topNodeType.createAndFill(null, [held(code), held(later)]);
    if (!doc) throw new Error('The document is valid');
    view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ doc, plugins: [createObjectViews()] }),
    });
    const [first, second] = [...view.dom.querySelectorAll('pre')];
    // Filled as the view is built, before any frame, with one code element for the text.
    expect(gutterLines(first)).toEqual([
      ['1', 'let a = 1;'],
      ['2', 'let b = 2;'],
    ]);
    expect(first?.querySelectorAll('code')).toHaveLength(1);
    expect(first?.querySelector('code')?.textContent).toBe('let a = 1;\nlet b = 2;');
    expect(first?.style.getPropertyValue('--de-code-gutter-digits')).toBe('3');
    expect(gutterLines(second).map(([number]) => number)).toEqual(['99', '100']);
    // A line break typed adds its number in the same update, before the browser paints.
    // After the first code's empty caption.
    view.dispatch(view.state.tr.insertText('\n', 14));
    expect(gutterLines(view.dom.querySelector('pre'))).toEqual([
      ['1', 'let a = 1;'],
      ['2', ''],
      ['3', 'let b = 2;'],
    ]);
  });

  it('DOCE-PAGINATION-11.2 breaks the gutter where forced lines wrap the code, and nowhere else', () => {
    const code = nodes.code_block?.create(null, documentSchema.text('abcdefgh\nij'));
    if (!code) throw new Error('The schema has code blocks');
    const doc = documentSchema.topNodeType.createAndFill(null, [held(code)]);
    if (!doc) throw new Error('The document is valid');
    let at = -1;
    doc.descendants((node, pos) => {
      if (node.type.name === 'code_block') at = pos;
      return at < 0;
    });
    // `abcde` wraps, `fgh\n` ends at the line feed, `ij` ends the code.
    const line = (from: number, to: number, end: 'wrap' | 'end') =>
      ({ from, to, width: 10, left: 0, top: 0, height: 14, end }) as const;
    const lines = [line(0, 5, 'wrap'), line(5, 9, 'wrap'), line(9, 11, 'end')];
    const forcedLines = { width: 100, lines, height: 42, overhead: 16 };
    const forced = new Plugin({
      props: {
        decorations: (state) =>
          DecorationSet.create(state.doc, [
            Decoration.node(at, at + code.nodeSize, {}, { forcedLines }),
          ]),
      },
    });
    view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ doc, plugins: [createObjectViews(), forced] }),
    });
    const rows = [...view.dom.querySelectorAll('.de-code-gutter__line')];
    expect(rows.map((row) => row.getAttribute('data-engine-lines'))).toEqual(['true', 'true']);
    // Each copy holds its line's pieces with a break between them.
    expect(rows.map((row) => row.querySelector('.de-code-gutter__text')?.innerHTML)).toEqual([
      'abcde<br>fgh',
      'ij',
    ]);
  });

  it("DOCE-PAGINATION-11.2 draws linked code's text and gutter on the lines it is handed, and again when they change", () => {
    const linked = nodes.linked_code_block?.create({
      url: 'https://example.com/a.ts',
      language: 'typescript',
      code: 'const a = 1;\n',
    });
    if (!linked) throw new Error('The schema has linked code');
    const doc = documentSchema.topNodeType.createAndFill(null, [linked]);
    if (!doc) throw new Error('The document is valid');
    // `const ` wraps, `a = 1;\n` ends at the line feed.
    const line = (from: number, to: number, end: 'wrap' | 'end') =>
      ({ from, to, width: 10, left: 0, top: 0, height: 14, end }) as const;
    const forcedLines = {
      width: 100,
      lines: [line(0, 6, 'wrap'), line(6, 13, 'end')],
      height: 28,
      overhead: 16,
    };
    const shown = { lines: true };
    const forced = new Plugin({
      props: {
        decorations: (state) =>
          shown.lines
            ? DecorationSet.create(state.doc, [Decoration.node(0, 1, {}, { forcedLines })])
            : DecorationSet.empty,
      },
    });
    view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ doc, plugins: [createObjectViews(), forced] }),
    });
    const code = view.dom.querySelector('pre > code');
    // The line ends at its last character, the space after the keyword, which keeps its token.
    const ends = [...(code?.querySelectorAll('.de-forced-lines__end') ?? [])];
    expect(ends.map((end) => end.textContent)).toEqual([' ']);
    expect(code?.querySelector('[data-token="keyword"]')?.textContent).toBe('const');
    expect(code?.textContent).toBe('const a = 1;\n');
    // The caption line is drawn beside the code, and the line feed at the end starts no row.
    const caption = view.dom.querySelector('.doc-linked-code-caption-line');
    expect(caption?.getAttribute('contenteditable')).toBe('false');
    const rows = [...view.dom.querySelectorAll('.de-code-gutter__line')];
    expect(rows.map((row) => row.querySelector('.de-code-gutter__text')?.innerHTML)).toEqual([
      'const <br>a = 1;',
    ]);
    shown.lines = false;
    view.dispatch(view.state.tr.setMeta('redraw', true));
    expect(code?.querySelectorAll('.de-forced-lines__end')).toHaveLength(0);
    expect(code?.textContent).toBe('const a = 1;\n');
  });

  it('DOCE-OBJECTS-3.1 numbers only linked code, or none, as the template states', () => {
    const code = nodes.code_block?.create(null, documentSchema.text('a'));
    const linked = nodes.linked_code_block?.create({ code: 'b\nc', startLine: 7 });
    if (!code || !linked) throw new Error('The schema has code and linked code');
    const doc = documentSchema.topNodeType.createAndFill(null, [held(code), linked]);
    if (!doc) throw new Error('The document is valid');
    view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ doc, plugins: [createObjectViews({ lineNumbers: 'linked' })] }),
    });
    const [authored, linkedPre] = [...view.dom.querySelectorAll('pre')];
    expect(authored?.querySelector('.de-code-gutter')).toBeNull();
    expect(gutterLines(linkedPre)).toEqual([
      ['7', 'b'],
      ['8', 'c'],
    ]);
    view.destroy();
    const template: TemplateFile = {
      ...BASE_TEMPLATE,
      styles: { ...BASE_TEMPLATE.styles, codeBlock: { lineNumbers: 'none' } },
    };
    const plugins = createDocumentEditing(documentSchema, { template: () => template });
    view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ doc, plugins }),
    });
    expect(view.dom.querySelectorAll('.de-code-gutter')).toHaveLength(0);
  });
});

const signature = (person: string, label: string, vector?: JsonValue) => ({
  type: 'signature',
  attrs: vector ? { person, label, vector } : { person, label },
});

describe('signatures', () => {
  it('DOCE-OBJECTS-3.2 draws an unsigned signature a script produced as the name alone, with no graphic', () => {
    const vector = {
      viewBox: { width: 100, height: 40 },
      paths: [{ d: 'M5 30 L95 10', fill: false, strokeWidth: 2 }],
    };
    const { doc } = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              {
                type: 'script',
                attrs: { id: 's0000001', source: 'signatures()' },
                content: [
                  {
                    type: 'paragraph',
                    content: [
                      signature('reviewer', 'Sam Reviewer'),
                      signature('ada', 'Ada', vector),
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      documentSchema,
    );
    view = new EditorView(appendElement(document.body, 'div'), {
      state: EditorState.create({ doc, plugins: [createObjectViews()] }),
    });
    const [unsigned, signed] = view.dom.querySelectorAll('.de-signature');
    expect(unsigned).toHaveAttribute('data-signed', 'false');
    expect(unsigned?.querySelector('svg')).toBeNull();
    expect(unsigned?.querySelector('.de-signature__name')).toHaveTextContent('Sam Reviewer');
    expect(signed).toHaveAttribute('data-signed', 'true');
    expect(signed?.querySelector('svg path')).not.toBeNull();
  });
});

const cell = (text: string) => ({
  type: 'tableCell',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

describe('tables', () => {
  it('DOCE-TABLES-1.8 keeps a table’s rows drawn when only its columns’ ids change', () => {
    const { doc } = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'table', content: [{ type: 'tableRow', content: [cell('a1')] }] }],
          },
        ],
      },
      documentSchema,
    );
    let at = -1;
    doc.descendants((node, pos) => {
      if (node.type.name === 'table') at = pos;
      return at < 0;
    });
    const shown = viewSelecting(EditorState.create({ doc }), at);
    const drawn = shown.nodeDOM(at);
    shown.dispatch(shown.state.tr.setNodeAttribute(at, 'columns', { c0ffee01: 'i' }));
    expect(shown.nodeDOM(at)).toBe(drawn);
    shown.dispatch(shown.state.tr.setNodeAttribute(at, 'captionEnabled', false));
    expect(shown.nodeDOM(at)).not.toBe(drawn);
  });
});
