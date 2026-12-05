import { Fragment, type Node, Slice } from 'prosemirror-model';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import tableSimple from '../../test/fixtures/documents/table-simple.json' with { type: 'json' };
import { expectPresent } from '../../test/narrowing.js';
import { type DocumentFile, readDocumentFile, type StoredNode } from '../model/index.js';
import { createDeleteInPlace } from './delete-in-place.js';
import { createDocumentEditing, documentKeys } from './document-editing.js';

const keys = documentKeys(documentSchema);
const words = (text: string): StoredNode => ({ type: 'text', text });
const paragraph = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

// Where a text starts, or where it ends with `end`.
function positionOf(doc: Node, text: string, end = false): number {
  let found = -1;
  doc.descendants((node, pos) => {
    const at = node.isText ? (node.text ?? '').indexOf(text) : -1;
    if (found < 0 && at >= 0) found = pos + at + (end ? text.length : 0);
    return found < 0;
  });
  return found;
}

// A state with the text from the end of `from` to the start of `to` selected.
function selecting(doc: Node, from: string, to: string): EditorState {
  const state = EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
  const range = TextSelection.create(doc, positionOf(doc, from, true), positionOf(doc, to));
  return state.apply(state.tr.setSelection(range));
}

function press(state: EditorState, key: 'Backspace' | 'Delete'): EditorState {
  let next = state;
  expect(expectPresent(keys[key])(state, (tr) => (next = next.apply(tr)))).toBe(true);
  return next;
}

// Each text block's text, in document order.
const blocks = (doc: Node): string[] => {
  const texts: string[] = [];
  doc.descendants((node) => {
    if (node.isTextblock) texts.push(node.textContent);
    return !node.isTextblock;
  });
  return texts;
};

// A view of a state, enough for the plugin's props, which keeps what they dispatch.
function viewOf(state: EditorState) {
  const view = {
    state,
    dispatch(tr: Transaction) {
      view.state = view.state.apply(tr);
    },
    serializeForClipboard: (slice: Slice) => ({
      dom: { innerHTML: `<p>${slice.content.textBetween(0, slice.content.size)}</p>` },
      text: slice.content.textBetween(0, slice.content.size),
    }),
  };
  return view;
}

const TABLE = readDocumentFile(
  {
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          paragraph(words('Before the table')),
          ...((tableSimple as unknown as DocumentFile).sections[0]?.content.slice(1) ?? []),
        ],
      },
    ],
  },
  documentSchema,
).doc;

describe('Backspace and Delete across a table, caption or footnote edge (DOCE-EDITING-2.10)', () => {
  it.each(['Backspace', 'Delete'] as const)(
    'DOCE-EDITING-2.10 %s keeps a paragraph and the caption after it apart',
    (key) => {
      const next = press(selecting(TABLE, 'Before', 'rainfall'), key);
      const texts = blocks(next.doc);
      expect(texts.slice(0, 2)).toEqual(['Before', 'rainfall']);
      expect(next.selection.from).toBe(positionOf(next.doc, 'Before', true));
    },
  );

  it('DOCE-EDITING-2.10 takes a paragraph whose whole text it covers, as a join would', () => {
    const state = selecting(TABLE, '', 'rainfall');
    const next = press(state, 'Backspace');
    expect(blocks(next.doc).slice(0, 2)).toEqual(['rainfall', 'Day']);
  });

  it('DOCE-EDITING-2.10 deletes the text of the cells it covers and keeps every cell', () => {
    const state = selecting(TABLE, 'Before', 'ay');
    const cells = blocks(state.doc).length;
    const next = press(state, 'Backspace');
    const texts = blocks(next.doc);
    expect(texts.slice(0, 3)).toEqual(['Before', '', 'ay']);
    expect(texts).toHaveLength(cells);
  });

  it('DOCE-EDITING-2.10 keeps the text and the footnote entry it ends in apart', () => {
    const doc = read(
      paragraph(
        words('Body'),
        { type: 'footnote', attrs: { id: 'n1' }, content: [words('Note words')] },
        words(' text after'),
      ),
    );
    const next = press(selecting(doc, 'text', 'words'), 'Backspace');
    const texts = blocks(next.doc);
    expect(texts[0]).toBe('Body text');
    expect(texts).toContain('words');
    expect(texts.join(' ')).not.toContain('after');
  });

  it('DOCE-EDITING-2.10 keeps a footnote entry it covers whose reference it keeps', () => {
    const note = (id: string, text: string) =>
      ({ type: 'footnote', attrs: { id }, content: [words(text)] }) as StoredNode;
    const doc = read(
      paragraph(
        words('Body'),
        note('n1', 'Alpha'),
        words(' then'),
        note('n2', 'Beta gamma'),
        words(' end'),
      ),
    );
    const next = press(selecting(doc, 'end', 'gamma'), 'Delete');
    expect(blocks(next.doc)).toEqual(['Body then end', '', 'gamma']);
  });

  it('DOCE-EDITING-2.10 still joins two paragraphs of one body', () => {
    const doc = read(paragraph(words('One')), paragraph(words('Two')));
    const next = press(selecting(doc, 'O', 'wo'), 'Backspace');
    expect(blocks(next.doc)).toEqual(['Owo']);
  });

  it('DOCE-EDITING-2.10 joins a paragraph into a list item, both in one body', () => {
    const list: StoredNode = {
      type: 'bulletList',
      content: [{ type: 'listItem', content: [paragraph(words('Item'))] }],
    };
    const doc = read(paragraph(words('Lead')), list);
    const next = press(selecting(doc, 'Le', 'em'), 'Delete');
    expect(blocks(next.doc)).toEqual(['Leem']);
  });
});

describe('typing, pasting and cutting across a table edge (DOCE-EDITING-2.10)', () => {
  const plugin = createDeleteInPlace();

  it('DOCE-EDITING-2.10 types where the selection started, keeping the caption apart', () => {
    const view = viewOf(selecting(TABLE, 'Before', 'rainfall'));
    const { from, to } = view.state.selection;
    const handled = plugin.props.handleTextInput?.call(
      plugin,
      view as unknown as EditorView,
      from,
      to,
      'X',
      () => view.state.tr,
    );
    expect(handled).toBe(true);
    expect(blocks(view.state.doc).slice(0, 2)).toEqual(['BeforeX', 'rainfall']);
  });

  it('DOCE-EDITING-2.10 pastes where the selection started, keeping the caption apart', () => {
    const view = viewOf(selecting(TABLE, 'Before', 'rainfall'));
    const slice = new Slice(Fragment.from(documentSchema.text('Y')), 0, 0);
    const handled = plugin.props.handlePaste?.call(
      plugin,
      view as unknown as EditorView,
      new Event('paste') as ClipboardEvent,
      slice,
    );
    expect(handled).toBe(true);
    expect(blocks(view.state.doc).slice(0, 2)).toEqual(['BeforeY', 'rainfall']);
  });

  it('DOCE-EDITING-2.10 cuts the selection, copying it and keeping the caption apart', () => {
    const view = viewOf(selecting(TABLE, 'Before', 'rainfall'));
    const data = new Map<string, string>();
    const event = {
      clipboardData: {
        clearData: () => data.clear(),
        setData: (type: string, value: string) => data.set(type, value),
      },
      preventDefault: () => undefined,
    } as unknown as ClipboardEvent;
    const cut = plugin.props.handleDOMEvents?.cut;
    expect(cut?.call(plugin, view as unknown as EditorView, event)).toBe(true);
    expect(data.get('text/plain')).toContain('Weekly');
    expect(blocks(view.state.doc).slice(0, 2)).toEqual(['Before', 'rainfall']);
  });

  it('DOCE-EDITING-2.10 leaves a selection between the bodies of two sections to the view', () => {
    const doc = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          { name: 'first', content: [paragraph(words('One'))] },
          { name: 'second', content: [paragraph(words('Two'))] },
        ],
      },
      documentSchema,
    ).doc;
    const view = viewOf(selecting(doc, 'O', 'wo'));
    const { from, to } = view.state.selection;
    expect(
      plugin.props.handleTextInput?.call(
        plugin,
        view as unknown as EditorView,
        from,
        to,
        'X',
        () => view.state.tr,
      ),
    ).toBe(false);
  });

  it('DOCE-EDITING-2.10 leaves a selection within one body to the view', () => {
    const doc = read(paragraph(words('One')), paragraph(words('Two')));
    const view = viewOf(selecting(doc, 'O', 'wo'));
    const { from, to } = view.state.selection;
    expect(
      plugin.props.handleTextInput?.call(
        plugin,
        view as unknown as EditorView,
        from,
        to,
        'X',
        () => view.state.tr,
      ),
    ).toBe(false);
  });
});
