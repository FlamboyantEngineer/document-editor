import { readdirSync } from 'node:fs';
import { Fragment, type Node as ProseMirrorNode, type NodeType, Slice } from 'prosemirror-model';
import { AllSelection, EditorState, TextSelection } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { clipboardEvent } from '../../test/clipboard-events.js';
import { documentSchema } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { readRegressionDocument, readTemplateFileAt } from '../../test/stored-fixtures.js';
import { createMemoryHost } from '../host/memory-host.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createDocumentSession } from '../session/document-session.js';
import { requireDefined } from '../utils/value-guards.js';
import { fitSlice, OWN_COPY_ATTR, ownSliceDepths } from './clipboard-fit.js';
import { createDocumentEditing } from './document-editing.js';

installEditorDom();

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (value = ''): StoredNode =>
  value ? { type: 'paragraph', content: [text(value)] } : { type: 'paragraph' };
const item = (...content: StoredNode[]): StoredNode => ({ type: 'list_item', content });
const list = (...items: StoredNode[]): StoredNode => ({ type: 'bullet_list', content: items });
const cell = (value: string): StoredNode => ({ type: 'table_cell', content: [paragraph(value)] });
const row = (...values: string[]): StoredNode => ({ type: 'table_row', content: values.map(cell) });

const CODE = 'line one\nline two\nline three';

// A document with a place of each kind a paste lands in, and a captioned code block.
const PLACES: StoredNode[] = [
  paragraph('Plain text'),
  paragraph(),
  { type: 'heading', attrs: { level: 2 }, content: [text('Heading text')] },
  list(item(paragraph('Item text'))),
  { type: 'blockquote', content: [paragraph('Quoted text')] },
  {
    type: 'table',
    content: [{ type: 'caption', content: [text('Table caption')] }, row('Cell text', 'Other')],
  },
  {
    type: 'figure',
    attrs: { src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', alt: '', width: 10, height: 10 },
    content: [{ type: 'caption', content: [text('Figure caption')] }],
  },
  {
    type: 'codeBlock',
    content: [{ type: 'caption', content: [text('Code caption')] }, text(CODE)],
  },
  {
    type: 'blockquote',
    content: [list(item(paragraph('Outer item'), list(item(paragraph('Deep item')))))],
  },
  paragraph('Last text'),
];

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

// An editor with the editing plugins, the element ids among them, which throw on invalid content.
function editor(content: readonly StoredNode[] = PLACES): EditorView {
  const { doc } = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content: [...content] }] },
    documentSchema,
  );
  const view = new EditorView(document.createElement('div'), {
    state: EditorState.create({ doc, plugins: createDocumentEditing(documentSchema, {}) }),
  });
  views.push(view);
  return view;
}

// The position of a text's first character, or `offset` characters after it.
function at(doc: ProseMirrorNode, value: string, offset = 0): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value) + offset;
    return found < 0;
  });
  if (found < 0) throw new Error(`No text ${value}`);
  return found;
}

// Two characters into the first text block of at least five whose ancestors' names pass.
function textStart(doc: ProseMirrorNode, passes: (path: readonly string[]) => boolean): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (!node.isTextblock || node.content.size < 5) return true;
    const $pos = doc.resolve(pos + 1);
    const path = Array.from({ length: $pos.depth + 1 }, (_, depth) => $pos.node(depth).type.name);
    if (passes(path)) found = pos + 3;
    return false;
  });
  if (found < 0) throw new Error('No such text block');
  return found;
}

// Whether a path of node names holds each of `names`, as many times as given.
const holds = (path: readonly string[], names: readonly string[]) =>
  names.every(
    (name) =>
      path.filter((each) => each === name).length >= names.filter((each) => each === name).length,
  );

// The inside of the first paragraph of a cell of a script's table.
function cellStart(doc: ProseMirrorNode): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === 'table_cell') {
      const $pos = doc.resolve(pos);
      const scripted = Array.from({ length: $pos.depth + 1 }, (_, depth) => $pos.node(depth)).some(
        (each) => each.type.name === 'script_block',
      );
      if (scripted) found = pos + 2;
    }
    return found < 0;
  });
  if (found < 0) throw new Error('No cell in a script');
  return found;
}

// A view of a regression document's state as a store session opens it, with its templates.
async function sessionView(name: string): Promise<EditorView> {
  const directory = 'test/fixtures/documents/templates';
  const templates = readdirSync(directory).map((file) =>
    readTemplateFileAt(`${directory}/${file}`),
  );
  const host = createMemoryHost({
    documents: [{ id: 'doc', content: readRegressionDocument(name) }],
    templates,
  });
  const session = createDocumentSession({ host, documentId: 'doc', mode: 'store' });
  await session.ready;
  const state = session.document.get()?.state;
  if (!state) throw new Error(`${name} did not open`);
  const view = new EditorView(document.createElement('div'), { state });
  views.push(view);
  return view;
}

// The first empty paragraph's inside.
function emptyParagraph(doc: ProseMirrorNode): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === 'paragraph' && node.content.size === 0) found = pos + 1;
    return found < 0;
  });
  return found;
}

const select = (view: EditorView, from: number, to = from) =>
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));

// Copies the selection as the browser's copy does, through the clipboard's serializer.
const copy = (view: EditorView) =>
  view.serializeForClipboard(view.state.selection.content()).dom.innerHTML;

const paste = (view: EditorView, html: string) => view.pasteHTML(html, clipboardEvent('paste'));

const count = (doc: ProseMirrorNode, type: string) => {
  let found = 0;
  doc.descendants((node) => {
    if (node.type.name === type) found += 1;
  });
  return found;
};

// A node's text, its blocks on lines of their own.
const textOf = (node: ProseMirrorNode) => node.textBetween(0, node.content.size, '\n');

const occurrences = (doc: ProseMirrorNode, value: string) =>
  doc.textBetween(0, doc.content.size, '\n').split(value).length - 1;

// The places, by a text in them, or the empty paragraph.
const PLACE_TEXTS = [
  'Plain text',
  'Heading text',
  'Item text',
  'Quoted text',
  'Cell text',
  'Table caption',
  'Figure caption',
  'line three',
];
const caretIn = (doc: ProseMirrorNode, place: string) =>
  place === 'an empty paragraph' ? emptyParagraph(doc) : at(doc, place, 2);

describe('pastes over the whole document', () => {
  it.each(['Table caption', 'Code caption'])(
    'DOCE-EDITING-5.7 pastes a copy that ends inside a %s over everything, the figure filled',
    (caption) => {
      const source = editor();
      select(source, at(source.state.doc, 'Plain text', 2), at(source.state.doc, caption, 3));
      const html = copy(source);
      const view = editor([paragraph('Other text')]);
      view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
      expect(paste(view, html)).toBe(true);
      const { doc } = view.state;
      expect(() => doc.check()).not.toThrow();
      expect(occurrences(doc, 'Other text')).toBe(0);
      expect(occurrences(doc, 'ain text')).toBe(1);
      // The figure cut open in its caption is closed with the table or code its type needs, which
      // the table rules then take out with its figure, as a table without a cell holds nothing.
      expect(count(doc, 'code_figure')).toBe(count(doc, 'code_block'));
      expect(count(doc, 'table_figure')).toBe(count(doc, 'table'));
      expect(count(doc, 'code_block')).toBe(caption === 'Code caption' ? 1 : 0);
    },
  );
});

describe('pasted slices that fit', () => {
  it.each(['an empty paragraph', ...PLACE_TEXTS])(
    'DOCE-EDITING-5.7 pastes code lines copied across a line end into %s',
    (place) => {
      const view = editor();
      select(view, at(view.state.doc, 'one'), at(view.state.doc, 'line two', 4));
      const html = copy(view);
      select(view, caretIn(view.state.doc, place));
      paste(view, html);
      view.state.doc.check();
      expect(occurrences(view.state.doc, 'one\nline')).toBe(2);
    },
  );

  it('DOCE-EDITING-5.7 makes code lines pasted into an empty paragraph a code block of their own', () => {
    const view = editor();
    select(view, at(view.state.doc, 'one'), at(view.state.doc, 'line two', 4));
    const html = copy(view);
    select(view, emptyParagraph(view.state.doc));
    paste(view, html);
    expect(count(view.state.doc, 'code_block')).toBe(2);
    expect(count(view.state.doc, 'code_figure')).toBe(2);
    expect(textOf(view.state.doc.child(0))).toContain('one\nline');
  });

  it('DOCE-EDITING-5.7 pastes a table cells copied over a select-all', () => {
    const view = editor();
    const { doc } = view.state;
    const first = doc.resolve(at(doc, 'Cell text')).before(-1);
    const last = doc.resolve(at(doc, 'Other')).before(-1);
    view.dispatch(view.state.tr.setSelection(CellSelection.create(doc, first, last)));
    const html = copy(view);
    select(view, at(view.state.doc, 'Plain'), at(view.state.doc, 'Last text', 9));
    paste(view, html);
    view.state.doc.check();
    expect(textOf(view.state.doc)).toContain('Cell text');
  });

  // The review's seeds, in documents opened as a session opens them, each a copy to after its
  // page's content: from a list in a list in a quote, pasted at the end of a list item's text; from
  // between the cells of a script's table, pasted into the cell after it, which only its script
  // writes, so nothing is pasted there.
  it.each([
    {
      name: 'nested-lists-continued',
      from: (doc: ProseMirrorNode) =>
        textStart(doc, (path) => holds(path, ['blockquote', 'list_item', 'list_item'])),
      to: (doc: ProseMirrorNode) =>
        doc
          .resolve(
            textStart(doc, (path) => holds(path, ['list_item']) && !holds(path, ['blockquote'])),
          )
          .end(),
      pasted: true,
    },
    {
      name: 'scripts',
      from: (doc: ProseMirrorNode) => doc.resolve(cellStart(doc)).before(-1),
      to: cellStart,
      pasted: false,
    },
  ])(
    'DOCE-EDITING-5.7 pastes a copy to the end of a page in $name',
    async ({ name, from, to, pasted }) => {
      const view = await sessionView(name);
      const { doc } = view.state;
      const start = from(doc);
      const html = view.serializeForClipboard(doc.slice(start, doc.resolve(start).after(3), true))
        .dom.innerHTML;
      select(view, to(doc));
      paste(view, html);
      view.state.doc.check();
      expect(view.state.doc.content.size > doc.content.size).toBe(pasted);
    },
  );

  // Fragments other ProseMirror editors cut open, with open depths of their own schema.
  const FOREIGN: readonly (readonly [string, string, string])[] = [
    [
      'rows with a list in each cell',
      '<table data-pm-slice="5 5 -2 []"><tbody><tr><th><ol><li><p> the long list</p></li><li><p>Entry 74</p></li></ol></th><td><ol><li><p>x</p></li></ol></td></tr></tbody></table>',
      'Entry 74',
    ],
    [
      'two columns',
      '<div data-layout-column="" data-pm-slice="2 2 []"><p>e</p></div><div data-layout-column=""><p>A plain paragraph</p><p>A styled p</p></div>',
      'A plain paragraph',
    ],
    [
      'uneven rows',
      '<table data-pm-slice="3 3 -2 []"><tbody><tr><td><p>he lantern room.</p></td></tr><tr><td><p>8</p></td><td><p>The station</p></td></tr></tbody></table>',
      'The station',
    ],
  ];
  const foreignCases = FOREIGN.flatMap(([label, html, landed]) =>
    ['an empty paragraph', ...PLACE_TEXTS].map((place) => [label, place, html, landed] as const),
  );
  it.each(foreignCases)(
    'DOCE-EDITING-5.7 pastes %s another editor cut open into %s',
    (_label, place, html, landed) => {
      const view = editor();
      select(view, caretIn(view.state.doc, place));
      paste(view, html);
      view.state.doc.check();
      expect(textOf(view.state.doc)).toContain(landed);
    },
  );
});

describe('the open depths of pasted HTML', () => {
  it('DOCE-EDITING-5.7 stamps this editor copies and keeps their open depths', () => {
    const view = editor();
    select(view, at(view.state.doc, 'Plain', 2), at(view.state.doc, 'Item text', 2));
    const html = copy(view);
    expect(html).toContain(`${OWN_COPY_ATTR}="true"`);
    expect(ownSliceDepths(html, document)).toBe(html);
  });

  it('DOCE-EDITING-5.7 drops the open depths of HTML another editor copied', () => {
    const html =
      '<table data-pm-slice="5 5 -2 []"><tbody><tr><td><p>x</p></td></tr></tbody></table>';
    expect(ownSliceDepths(html, document)).toBe(
      '<table><tbody><tr><td><p>x</p></td></tr></tbody></table>',
    );
    expect(ownSliceDepths('<p>plain</p>', document)).toBe('<p>plain</p>');
  });
});

// A node made unchecked, as a parse makes them.
const node = (name: string, ...rest: Parameters<NodeType['create']>) =>
  requireDefined(documentSchema.nodes[name], name).create(...rest);

const p = (value: string) => node('paragraph', null, documentSchema.text(value));

describe('fitSlice', () => {
  it('DOCE-EDITING-5.7 returns a slice that fits as it is', () => {
    const slice = new Slice(Fragment.from(node('list_item', null, p('a'))), 1, 1);
    expect(fitSlice(slice)).toBe(slice);
  });

  it('DOCE-EDITING-5.7 gives a closed list item that starts with a list its empty paragraph', () => {
    const inner = node('bullet_list', null, node('list_item', null, p('deep')));
    const fitted = fitSlice(new Slice(Fragment.from(node('list_item', null, inner)), 0, 0));
    expect(fitted.content.firstChild?.firstChild?.type.name).toBe('paragraph');
    expect(fitted.content.firstChild?.firstChild?.content.size).toBe(0);
    fitted.content.firstChild?.check();
  });

  it('DOCE-EDITING-5.7 takes a holder out of a holder that cannot hold it', () => {
    const code = node('code_figure', null, [
      node('code_caption', null),
      node('code_block', null, documentSchema.text('x = 1')),
    ]);
    const fitted = fitSlice(new Slice(Fragment.from(node('code_figure', null, code)), 2, 2));
    expect(fitted.content.firstChild).toBe(code);
    expect([fitted.openStart, fitted.openEnd]).toEqual([1, 1]);
  });

  it('DOCE-EDITING-5.7 closes the nodes below smaller open depths, filling them', () => {
    const page = node('page', null, node('page_content', null, p('body')));
    const fitted = fitSlice(new Slice(Fragment.from(page), 2, 2), { openStart: 0, openEnd: 0 });
    expect([fitted.openStart, fitted.openEnd]).toEqual([0, 0]);
    expect(fitted.content.firstChild?.childCount).toBe(4);
    fitted.content.firstChild?.check();
  });
});
