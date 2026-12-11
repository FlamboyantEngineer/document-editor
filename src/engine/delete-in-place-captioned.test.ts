// A selection from inside a caption over its table or code block, to the text after it
// (DOCE-EDITING-2.10): the object and its whole caption go, and what replaces the selection lands
// where the object stood, at the start of what is left of the paragraph after it.

import { userEvent } from '@testing-library/user-event';
import { Fragment, type Node, Slice } from 'prosemirror-model';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import tableSimple from '../../test/fixtures/documents/table-simple.json' with { type: 'json' };
import { expectPresent } from '../../test/narrowing.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createDeleteInPlace } from './delete-in-place.js';
import { createDocumentEditing, createDocumentKeys } from './document-editing.js';
import { createSectionTextSelection } from './section-text-selection.js';
import { writerChange } from './writer-change.js';

installEditorDom();

const keys = createDocumentKeys(documentSchema);
const plugin = createDeleteInPlace();
const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const [table] = tableSimple.sections[0]?.content.slice(1) ?? [];
const code: StoredNode = {
  type: 'codeBlock',
  attrs: { language: 'typescript' },
  content: [
    { type: 'caption', content: [{ type: 'text', text: 'Reading a sensor' }] },
    { type: 'text', text: 'const value = read();' },
  ],
};
const read = (object: StoredNode) =>
  readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [paragraph('Lead text'), object, paragraph('Each requirement names')],
        },
      ],
    },
    documentSchema,
  ).doc;

const OBJECTS = [
  ['table', expectPresent(table) as StoredNode, 'Weekly ', 'rainfall'],
  ['code block', code, 'Reading ', 'a sensor'],
] as const;

function positionOf(doc: Node, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    const at = node.isText ? (node.text ?? '').indexOf(text) : -1;
    if (found < 0 && at >= 0) found = pos + at;
    return found < 0;
  });
  return found;
}

const blocks = (doc: Node): string[] => {
  const texts: string[] = [];
  doc.descendants((node) => {
    if (node.isTextblock) texts.push(node.textContent);
    return !node.isTextblock;
  });
  return texts;
};

// The body's text blocks, without the page header's and footer's.
const body = (next: Node) => blocks(next).filter((text) => !/^(Header|Footer)/.test(text));

// A writer's state with the text from inside the caption, at `rest`, to "names" selected, made
// backwards too, as a drag from the paragraph back into the caption makes it.
function selecting(doc: Node, rest: string, backwards = false, suggesting = false) {
  const plugins = createDocumentEditing(documentSchema, { author: () => 'grace' });
  const state = EditorState.create({ doc, plugins: [...plugins, plugin] });
  const [from, to] = [positionOf(doc, rest), positionOf(doc, 'names')];
  const range = backwards
    ? TextSelection.create(doc, to, from)
    : TextSelection.create(doc, from, to);
  const place = document.createElement('div');
  document.body.append(place);
  const view: EditorView = new EditorView(place, {
    state: state.apply(state.tr.setSelection(range)),
    dispatchTransaction: (tr: Transaction) => {
      view.updateState(
        view.state.apply(
          writerChange(tr, view.state, { suggesting, author: 'grace', decides: false }),
        ),
      );
    },
  });
  return view;
}

const typed = (view: EditorView, text: string) => {
  const { from, to } = view.state.selection;
  const insert = () => view.state.tr.insertText(text, from, to);
  const handled = plugin.props.handleTextInput?.call(plugin, view, from, to, text, insert);
  if (!handled) view.dispatch(insert());
};

describe.each(OBJECTS)('a selection from a caption over its %s', (_kind, object, kept, rest) => {
  const doc = read(object);

  it.each([false, true])(
    'DOCE-EDITING-2.10 takes the object and its whole caption, typing where it stood (backwards %s)',
    (backwards) => {
      const view = selecting(doc, rest, backwards);
      for (const letter of 'ABC') typed(view, letter);
      expect(blocks(view.state.doc)).toEqual(['Lead text', 'ABCnames']);
      expect(view.state.selection.from).toBe(positionOf(view.state.doc, 'names'));
      view.destroy();
    },
  );

  it('DOCE-EDITING-2.10 inserts text sent in one piece whole', () => {
    const view = selecting(doc, rest);
    typed(view, 'ABC');
    expect(blocks(view.state.doc)).toEqual(['Lead text', 'ABCnames']);
    view.destroy();
  });

  it.each(['Backspace', 'Delete'] as const)(
    'DOCE-EDITING-2.10 %s takes the caption whole',
    (key) => {
      const view = selecting(doc, rest);
      expect(expectPresent(keys[key])(view.state, view.dispatch)).toBe(true);
      expect(blocks(view.state.doc)).toEqual(['Lead text', 'names']);
      expect(blocks(view.state.doc).join(' ')).not.toContain(kept.trim());
      view.destroy();
    },
  );

  it('DOCE-EDITING-2.10 pastes where the object stood', () => {
    const view = selecting(doc, rest);
    const slice = new Slice(Fragment.from(documentSchema.text('Y')), 0, 0);
    const paste = Object.assign(new Event('paste'), { clipboardData: null });
    expect(plugin.props.handlePaste?.call(plugin, view, paste, slice)).toBe(true);
    expect(blocks(view.state.doc)).toEqual(['Lead text', 'Ynames']);
    view.destroy();
  });

  it('DOCE-EDITING-2.10 cuts the object with its caption', async () => {
    const view = selecting(doc, rest);
    view.focus();
    const data = await userEvent.setup({ document }).cut();
    expect(data?.getData('text/plain')).toContain('requirement');
    expect(blocks(view.state.doc)).toEqual(['Lead text', 'names']);
    view.destroy();
  });

  it('DOCE-EDITING-2.10 DOCE-SUGGESTIONS-1.1 strikes the text alone while suggesting, the typed letters together', () => {
    const view = selecting(doc, rest, false, true);
    for (const letter of 'ABC') typed(view, letter);
    const texts = blocks(view.state.doc);
    // Nothing goes outright: the selected text is struck, and the letters follow it.
    expect(texts).toEqual([
      ...blocks(doc).slice(0, 1),
      `${kept}${rest}ABC`,
      ...blocks(doc).slice(2),
    ]);
    let struck = '';
    view.state.doc.descendants((node) => {
      if (node.marks.some((mark) => mark.type.name === 'deletion')) struck += node.text ?? '';
    });
    expect(struck.startsWith(rest)).toBe(true);
    expect(struck.endsWith('Each requirement ')).toBe(true);
    view.destroy();
  });
});

describe('a selection from a caption over its table into the next section', () => {
  // Two sections: the table, then a heading and a paragraph in the second.
  const doc = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        { name: 'first', content: [paragraph('Lead text'), expectPresent(table) as StoredNode] },
        {
          name: 'second',
          content: [
            { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Glossary' }] },
            paragraph('Each requirement names'),
          ],
        },
      ],
    },
    documentSchema,
  ).doc;
  const selection = expectPresent(
    createSectionTextSelection(
      doc.resolve(positionOf(doc, 'rainfall')),
      doc.resolve(positionOf(doc, 'requirement')),
    ),
  );
  const state = EditorState.create({ doc, selection });

  it('DOCE-EDITING-2.10 DOCE-EDITING-2.16 types where the table stood, keeping each side in its section', () => {
    expect(body(state.apply(state.tr.insertText('QZ')).doc)).toEqual([
      'Lead text',
      'QZ',
      'requirement names',
    ]);
  });

  it('DOCE-EDITING-2.10 deletes the caption whole with its table', () => {
    expect(body(state.apply(state.tr.deleteSelection()).doc)).toEqual([
      'Lead text',
      'requirement names',
    ]);
  });
});
