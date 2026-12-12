import { Fragment, type Node, Slice } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { clipboardEvent, dataTransfer } from '../../test/clipboard-events.js';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createDocumentEditing, type DocumentEditingOptions } from './index.js';

const paragraph = (text = ''): StoredNode => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

// A view of one paragraph of the text, the caret at its end, or the range given selected.
function viewOf(text: string, range?: [number, number], options: DocumentEditingOptions = {}) {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content: [paragraph(text)] }] },
    documentSchema,
  ).doc;
  let start = 0;
  doc.descendants((node, pos) => {
    if (node.isTextblock && !start) start = pos + 1;
    return !start;
  });
  const state = EditorState.create({
    doc,
    plugins: createDocumentEditing(documentSchema, options),
  });
  const selection = range
    ? TextSelection.create(doc, start + range[0], start + range[1])
    : TextSelection.create(doc, start + text.length);
  const view = new EditorView(document.createElement('div'), {
    state: state.apply(state.tr.setSelection(selection)),
  });
  views.push(view);
  return view;
}

// Types the text a key at a time through the plugins' text input handlers.
function type(view: EditorView, typed: string): void {
  for (const char of typed) {
    const { from, to } = view.state.selection;
    const handled = view.someProp('handleTextInput', (handle) =>
      handle(view, from, to, char, () => view.state.tr.insertText(char, from, to)),
    );
    if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
  }
}

const press = (view: EditorView, key: string) =>
  Boolean(
    view.someProp('handleKeyDown', (handle) => handle(view, new KeyboardEvent('keydown', { key }))),
  );

// Pastes plain text as the clipboard gives it.
function paste(view: EditorView, text: string): boolean {
  const event = clipboardEvent('paste', dataTransfer({ data: { 'text/plain': text } }));
  // The slice ProseMirror parses from one line of plain text.
  const slice = new Slice(Fragment.from(view.state.schema.text(text)), 0, 0);
  return Boolean(view.someProp('handlePaste', (handle) => handle(view, event, slice)));
}

// Each text run of the document, a link's with its address.
function runs(doc: Node): string[] {
  const parts: string[] = [];
  doc.descendants((node) => {
    if (!node.isText) return true;
    const link = node.marks.find((mark) => mark.type.name === 'link');
    parts.push(link ? `[${node.text ?? ''}](${String(link.attrs.href)})` : (node.text ?? ''));
    return true;
  });
  return parts;
}

describe('addresses as links', () => {
  it('DOCE-EDITING-6.7 links a web address followed by a space, past the punctuation after it', () => {
    const view = viewOf('See ');
    type(view, 'https://example.org/a?b=1 and www.example.org/x. (https://example.org/(y)) ');
    expect(runs(view.state.doc)).toEqual([
      'See ',
      '[https://example.org/a?b=1](https://example.org/a?b=1)',
      ' and ',
      '[www.example.org/x](https://www.example.org/x)',
      '. (',
      '[https://example.org/(y)](https://example.org/(y))',
      ') ',
    ]);
    // Text typed after the link is not part of it.
    type(view, 'next');
    expect(runs(view.state.doc).at(-1)).toBe(') next');
  });

  it.each([
    ['https://example.org/a--b', '', ''],
    ['https://example.org/_news_/release', '', ''],
    ['https://example.org/help', '[', '].'],
    ["https://example.org/O'Connor/year(tm)", '(', ')'],
    ['https://example.org/items[2]', '', ','],
  ])(
    'DOCE-EDITING-6.7 DOCE-EDITING-6.2 DOCE-EDITING-6.3 keeps %s literal',
    (url, before, after) => {
      for (const enter of [true, false]) {
        const view = viewOf('');
        type(view, before + url + after);
        if (enter) press(view, 'Enter');
        else type(view, ' ');
        expect(runs(view.state.doc)).toEqual(
          [before, '[' + url + '](' + url + ')', after + (enter ? '' : ' ')].filter(Boolean),
        );
        if (!enter) {
          expect(press(view, 'Backspace')).toBe(true);
          expect(runs(view.state.doc)).toEqual([before + url + after + ' ']);
        }
      }
    },
  );

  it('DOCE-EDITING-6.7 leaves text that is not a whole address, and code', () => {
    for (const typed of ['https://localhost ', 'wwwexample.org ', 'xhttps://example.org ']) {
      const view = viewOf('');
      type(view, typed);
      expect(runs(view.state.doc), typed).toEqual([typed]);
    }
    const code = viewOf('');
    type(code, '`https://example.org` ');
    expect(runs(code.state.doc)).toEqual(['https://example.org', ' ']);
  });

  it('DOCE-EDITING-6.7 DOCE-EDITING-6.4 takes the link back on Backspace right after', () => {
    const view = viewOf('');
    type(view, 'https://example.org ');
    expect(press(view, 'Backspace')).toBe(true);
    expect(runs(view.state.doc)).toEqual(['https://example.org ']);
  });

  it('DOCE-EDITING-6.7 links a web address the writer ends with Enter', () => {
    const view = viewOf('Visit https://example.org/a.');
    press(view, 'Enter');
    const { doc } = view.state;
    const text = doc.textContent;
    expect(text).toBe('Visit https://example.org/a.');
    expect(runs(doc)).toEqual(['Visit ', '[https://example.org/a](https://example.org/a)', '.']);
  });

  it('DOCE-EDITING-6.7 links selected text to an address pasted over it', () => {
    const view = viewOf('Read the datasheet now', [9, 18]);
    expect(paste(view, ' https://example.org/sheet ')).toBe(true);
    expect(runs(view.state.doc)).toEqual([
      'Read the ',
      '[datasheet](https://example.org/sheet)',
      ' now',
    ]);
    // Text that is not one address, or no selection, pastes as usual.
    expect(paste(viewOf('Read the datasheet', [9, 18]), 'see https://example.org')).toBe(false);
    expect(paste(viewOf('Read the datasheet'), 'https://example.org')).toBe(false);
  });

  it('DOCE-EDITING-6.5 leaves addresses as typed with the links group off', () => {
    const view = viewOf('', undefined, { typingRules: { links: false } });
    type(view, 'https://example.org ');
    expect(runs(view.state.doc)).toEqual(['https://example.org ']);
  });
});
