import { Fragment, type Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { EditorState, Plugin, TextSelection } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { clipboardEvent, dataTransfer, dragEvent } from '../../test/clipboard-events.js';
import { documentSchema, parseMarkup } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { caretAt, footnoteParts, footnoteState, note } from '../../test/footnote-fixtures.js';
import { BASE_TEMPLATE, readDocumentFile, type StoredNode } from '../model/index.js';
import { createClipboard, type PasteFilter } from './clipboard.js';
import { copiedText, pasteUnformattedText } from './clipboard-text.js';
import { createContents } from './contents.js';
import { createElementIds } from './element-ids.js';
import { createFootnotes } from './footnotes.js';

installEditorDom();

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });
const heading = (level: number, value: string): StoredNode => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
});
const item = (value: string): StoredNode => ({
  type: 'list_item',
  content: [paragraph(text(value))],
});

const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

// The position of a text's first character, or of the character `offset` after it.
function at(doc: ProseMirrorNode, value: string, offset = 0): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value)) {
      found = pos + (node.text.indexOf(value) || 0) + offset;
    }
    return found < 0;
  });
  return found;
}

function viewOf(doc: ProseMirrorNode, plugins: Plugin[], caret: string) {
  const state = EditorState.create({ doc, plugins });
  const view = new EditorView(document.createElement('div'), {
    state: state.apply(state.tr.setSelection(TextSelection.create(doc, at(doc, caret)))),
  });
  return view;
}

// jsdom has no clipboard events; a plain event stands in for the one a paste sends.
const pasteEvent = () => clipboardEvent('paste');
const pasteHtml = (view: EditorView, html: string) => view.pasteHTML(html, pasteEvent());
const pasteText = (view: EditorView, value: string) => view.pasteText(value, pasteEvent());

// The document's body blocks as `type:text`.
function blocks(doc: ProseMirrorNode): string[] {
  const found: string[] = [];
  doc.descendants((node) => {
    if (node.isTextblock) found.push(`${node.type.name}:${node.textContent}`);
    return !node.isTextblock;
  });
  return found;
}

function marksOf(doc: ProseMirrorNode): string[] {
  const names = new Set<string>();
  doc.descendants((node) => {
    for (const mark of node.marks) names.add(mark.type.name);
  });
  return [...names];
}

const marksAt = (doc: ProseMirrorNode, value: string) =>
  doc.nodeAt(at(doc, value))?.marks.map((mark) => mark.type.name);

const REVIEWED =
  '<p data-id="aaaa0001" data-au="ada"><mark data-comment-id="c1">Noted</mark> ' +
  '<ins data-id="s1" data-au="bea">added</ins><del data-id="s2" data-au="bea">gone</del> ' +
  '<span data-format-change="[]" data-id="s3" data-au="bea"><strong>set</strong></span> ' +
  '<span data-signature="ada" data-signature-name="Ada"></span>end</p>';

describe('the paste pipeline', () => {
  it('DOCE-EDITING-5.1 runs the registered filters in order, with the state at the paste', () => {
    const seen: string[] = [];
    const filter =
      (name: string): PasteFilter =>
      (slice, state) => {
        seen.push(`${name}:${state.selection.$from.parent.textContent}`);
        return slice;
      };
    const view = viewOf(
      read(paragraph(text('Target'))),
      [createClipboard(documentSchema, { filters: [filter('first'), filter('second')] })],
      'Target',
    );
    pasteHtml(view, '<p>Pasted</p>');
    expect(seen).toEqual(['first:Target', 'second:Target']);
    expect(blocks(view.state.doc)).toEqual(['paragraph:PastedTarget']);
    view.destroy();
  });

  it('DOCE-EDITING-5.1 fits what is pasted into a footnote entry to the entry, as its filter does', () => {
    const start = caretAt(footnoteState([paragraph(text('Body'), note('n1', 'Entry'))]), 'Entry');
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        doc: start.doc,
        selection: start.selection,
        plugins: [createFootnotes(), createClipboard(documentSchema)],
      }),
    });
    pasteHtml(view, '<h2>One</h2><p>Two</p>');
    expect(footnoteParts(view.state)).toEqual(['marker:n1', 'entry:n1:One TwoEntry']);
    view.destroy();
  });

  it('DOCE-FOOTNOTES-1.6 keeps text pasted across a hard break on one line in a note', () => {
    const start = caretAt(footnoteState([paragraph(text('Body'), note('n1', 'Entry'))]), 'Entry');
    const view = viewOf(start.doc, [createFootnotes(), createClipboard(documentSchema)], 'Entry');
    pasteHtml(view, '<p>One<br>Two</p><p>Three</p>');
    expect(footnoteParts(view.state)).toEqual(['marker:n1', 'entry:n1:One Two ThreeEntry']);
    view.destroy();
  });

  it('DOCE-EDITING-5.1 keeps the selection when everything pasted is filtered out', () => {
    const doc = parseMarkup('<p>Keep this</p>');
    const view = viewOf(doc, [createClipboard(documentSchema)], 'this');
    const from = at(doc, 'this');
    const selection = TextSelection.create(doc, from, from + 4);
    view.dispatch(view.state.tr.setSelection(selection));
    pasteHtml(view, '<p><del data-id="s1" data-au="bea">gone</del></p>');
    expect(view.state.doc.eq(doc)).toBe(true);
    expect(view.state.selection.eq(selection)).toBe(true);
    view.destroy();
  });

  it('DOCE-EDITING-5.1 leaves a paste of a file alone to the handlers after the clipboard', () => {
    const doc = parseMarkup('<p>Keep this</p>');
    const files: string[] = [];
    const later = new Plugin({
      props: {
        handlePaste: (_view, event) => {
          files.push(...[...(event.clipboardData?.files ?? [])].map((file) => file.name));
          return true;
        },
      },
    });
    const view = viewOf(doc, [createClipboard(documentSchema), later], 'this');
    const image = new File(['png'], 'chart.png', { type: 'image/png' });
    const event = clipboardEvent('paste', dataTransfer({ files: [image] }));
    view.someProp('handlePaste', (handle) => handle(view, event, Slice.empty));
    expect(files).toEqual(['chart.png']);
    expect(view.state.doc.eq(doc)).toBe(true);
    view.destroy();
  });

  it('DOCE-EDITING-5.3 respects formatting switched on or off at the caret before pasting', () => {
    const doc = parseMarkup('<p>Plain <strong>Bold</strong></p>');
    const view = viewOf(doc, [createClipboard(documentSchema)], 'Plain');
    view.dispatch(view.state.tr.addStoredMark(documentSchema.mark('strong')));
    pasteText(view, 'First\nSecond');
    expect(marksAt(view.state.doc, 'First')).toEqual(['strong']);
    expect(marksAt(view.state.doc, 'Second')).toEqual(['strong']);
    const after = view.state.doc;
    const inside = TextSelection.create(after, at(after, 'Bold', 1));
    view.dispatch(view.state.tr.setSelection(inside).setStoredMarks([]));
    pasteText(view, 'third');
    expect(marksAt(view.state.doc, 'third')).toEqual([]);
    view.destroy();
  });

  it('DOCE-EDITING-5.7 keeps a final hard break copied from inside a paragraph', () => {
    const doc = parseMarkup('<p>One<br>Two</p>');
    const view = viewOf(doc, [createClipboard(documentSchema)], 'One');
    const end = at(doc, 'Two');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, at(doc, 'One'), end)));
    const { dom } = view.serializeForClipboard(view.state.selection.content());
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, end)));
    pasteHtml(view, dom.innerHTML);
    expect(view.state.doc.eq(parseMarkup('<p>One<br>One<br>Two</p>'))).toBe(true);
    pasteHtml(view, '<p>Foreign<br></p>');
    expect(view.state.doc.eq(parseMarkup('<p>One<br>One<br>ForeignTwo</p>'))).toBe(true);
    view.destroy();
  });

  it('DOCE-EDITING-5.2 pastes a copy: new ids, no review marks, no deleted text, no signatures', () => {
    let next = 0;
    const view = viewOf(
      read(paragraph(text('Target'))),
      [
        createClipboard(documentSchema),
        createElementIds({ author: () => 'cy', newId: () => `bbbb000${String((next += 1))}` }),
      ],
      'Target',
    );
    pasteHtml(view, `${REVIEWED}<p data-id="aaaa0002" data-au="ada">Second</p>`);
    expect(blocks(view.state.doc)).toEqual([
      'paragraph:Noted added set end',
      'paragraph:SecondTarget',
    ]);
    // The suggested formatting stays, as a change the copy has taken; its record does not.
    expect(marksOf(view.state.doc)).toEqual(['strong']);
    const kept: unknown[] = [];
    view.state.doc.descendants((node) => {
      if (node.type.name === 'signature' || node.attrs.dataAuthor === 'ada') kept.push(node.attrs);
    });
    expect(kept).toEqual([]);
    view.destroy();
  });

  it('DOCE-EDITING-5.2 pastes the surviving halves of a tracked split', () => {
    const view = viewOf(
      read(paragraph(text('Target'))),
      [createClipboard(documentSchema)],
      'Target',
    );
    const split = 'data-suggestion-split-id="s1"';
    pasteHtml(
      view,
      `<p ${split} data-suggestion-split-kind="deletion"><del data-id="s1">Old text</del></p>` +
        `<p ${split} data-suggestion-split-kind="insertion">Old </p>` +
        `<p ${split} data-suggestion-split-kind="insertion">text</p>`,
    );
    expect(blocks(view.state.doc)).toEqual(['paragraph:Old', 'paragraph:textTarget']);
    view.destroy();
  });

  it('DOCE-EDITING-5.2 keeps content dragged within the document as it is, and still filters it', () => {
    const doc = read(paragraph(text('Target')));
    let filtered = 0;
    const clipboard = createClipboard(documentSchema, {
      filters: [
        (slice) => {
          filtered += 1;
          return slice;
        },
      ],
    });
    const view = viewOf(doc, [clipboard], 'Target');
    const source = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        doc: readDocumentFile(
          { formatVersion: 1, sections: [{ name: null, content: [] }] },
          documentSchema,
        ).doc,
      }),
    });
    pasteHtml(source, REVIEWED);
    const slice = new Slice(Fragment.from(source.state.doc.firstChild ?? []), 0, 0);
    const transform = (moves: boolean) => {
      view.dragging = { slice, move: moves };
      const event = dragEvent('drop', null, { ctrlKey: !moves });
      clipboard.props.handleDOMEvents?.drop?.call(clipboard, view, event);
      return clipboard.props.transformPasted?.call(clipboard, slice, view, false);
    };
    expect(transform(true)).toBe(slice);
    const copied = transform(false);
    expect(copied).not.toBe(slice);
    expect(copied?.content.textBetween(0, copied.content.size)).not.toContain('gone');
    expect(filtered).toBe(2);
    view.destroy();
    source.destroy();
  });

  it('DOCE-EDITING-5.2 DOCE-FORMAT-1.5 pastes back a kept node this editor copied, and no other', () => {
    const poster: StoredNode = { type: 'poster', attrs: { size: 2 } };
    const { doc } = readDocumentFile(
      {
        formatVersion: 1,
        sections: [{ name: null, content: [paragraph(text('Target')), poster] }],
      },
      documentSchema,
      { unknown: 'keep' },
    );
    const view = viewOf(doc, [createClipboard(documentSchema)], 'Target');
    const kept = (): unknown[] => {
      const found: unknown[] = [];
      view.state.doc.descendants((node) => {
        if (node.type.name.startsWith('kept_')) found.push(node.attrs.stored);
      });
      return found;
    };
    // Another writer's suggestion, written as a placeholder: a paste must not take it as stored.
    const forged = JSON.stringify(
      paragraph({
        type: 'text',
        text: 'x',
        marks: [{ type: 'insertion', attrs: { id: 's9', author: 'someone-else' } }],
      }),
    );
    pasteHtml(view, `<div data-kept-node='${forged}'></div><p>Pasted</p>`);
    expect(kept()).toEqual([poster]);
    // A copy of the placeholder from this editor pastes back with its stored node.
    let end = 0;
    view.state.doc.forEach((node, offset) => {
      if (node.type.name === 'kept_block') end = offset;
    });
    const copied = view.serializeForClipboard(
      new Slice(Fragment.from(view.state.doc.nodeAt(end) ?? []), 0, 0),
    );
    pasteHtml(view, copied.dom.innerHTML);
    expect(kept()).toEqual([poster, poster]);
    view.destroy();
  });

  it('DOCE-EDITING-5.3 reads pasted plain text one paragraph per line, keeping empty lines', () => {
    const view = viewOf(
      read(paragraph(text('Target'))),
      [createClipboard(documentSchema)],
      'Target',
    );
    pasteText(view, 'One\r\n\r\nTwo\n');
    expect(blocks(view.state.doc)).toEqual([
      'paragraph:One',
      'paragraph:',
      'paragraph:Two',
      'paragraph:Target',
    ]);
    view.destroy();
  });

  it('DOCE-EDITING-5.6 keeps the formatting of a paste into another editor', () => {
    const doc = parseMarkup('<p><strong>Bold</strong></p>');
    const clipboard = createClipboard(documentSchema);
    const view = viewOf(doc, [clipboard], 'Bold');
    const other = viewOf(doc, [clipboard], 'Bold');
    for (const editor of [view, other]) {
      editor.dispatch(editor.state.tr.setSelection(TextSelection.create(doc, at(doc, 'Bold', 2))));
    }
    const paste = view.pasteText.bind(view);
    view.pasteText = (value) => paste(value, pasteEvent());
    view.setProps({
      transformPastedText(value) {
        pasteText(other, 'second');
        return value;
      },
    });
    pasteUnformattedText(view, 'first');
    expect(blocks(view.state.doc)).toEqual(['paragraph:Bofirstld']);
    expect(blocks(other.state.doc)).toEqual(['paragraph:Bosecondld']);
    expect(marksAt(view.state.doc, 'first')).toEqual([]);
    expect(marksAt(other.state.doc, 'second')).toEqual(['strong']);
    view.destroy();
    other.destroy();
  });

  it('DOCE-EDITING-5.3 DOCE-SUGGESTIONS-1.8 pastes plain text with the formatting at the caret, outside the suggestion there', () => {
    const struck = parseMarkup(
      '<p data-id="aaaa0001">Keep <strong><del data-id="s2" data-au="bea">gone</del></strong> rest</p>',
    );
    const view = viewOf(struck, [createClipboard(documentSchema)], 'gone');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(struck, at(struck, 'gone', 2))));
    pasteText(view, 'new');
    expect(blocks(view.state.doc)).toEqual(['paragraph:Keep gonewne rest']);
    const pasted: string[] = [];
    view.state.doc.descendants((node) => {
      if (node.text === 'new') pasted.push(...node.marks.map((mark) => mark.type.name));
    });
    expect(pasted).toEqual(['strong']);
    view.destroy();
  });

  it('DOCE-FORMAT-6.2 cleans pasted word processor HTML, its tracked changes accepted', () => {
    const view = viewOf(
      read(paragraph(text('Target'))),
      [createClipboard(documentSchema)],
      'Target',
    );
    pasteHtml(
      view,
      '<p class="MsoNormal">Kept <ins cite="mailto:a">new</ins><del cite="mailto:a">old</del>' +
        '<span class="MsoCommentReference"><a class="msocomanchor" href="#_msocom_1">[A1]</a></span></p>' +
        '<div style="mso-element:comment-list"><div style="mso-element:comment"><p class="MsoCommentText">Remark</p></div></div>',
    );
    expect(blocks(view.state.doc)).toEqual(['paragraph:Kept newTarget']);
    expect(marksOf(view.state.doc)).toEqual([]);
    view.destroy();
  });
});

const template = () => BASE_TEMPLATE;

const cell = (value: string, attrs?: NonNullable<StoredNode['attrs']>): StoredNode => {
  const node: StoredNode = { type: 'tableCell' };
  if (attrs) node.attrs = attrs;
  node.content = [paragraph(text(value)), paragraph(text(`${value}\tmore`))];
  return node;
};

describe('copied text', () => {
  const doc = read(
    heading(1, 'Scope'),
    paragraph(text('Body')),
    heading(2, 'Detail'),
    { type: 'ordered_list', attrs: { start: 3 }, content: [item('Third'), item('Fourth')] },
    {
      type: 'bullet_list',
      content: [
        {
          type: 'list_item',
          content: [paragraph(text('Point')), { type: 'bullet_list', content: [item('Inner')] }],
        },
      ],
    },
    { type: 'toc_block', attrs: { kind: 'toc' } },
    heading(1, 'Annex'),
  );

  const select = (from: number, to: number, plugins: Plugin[] = []) => {
    const state = EditorState.create({ doc, plugins });
    return state.apply(state.tr.setSelection(TextSelection.create(doc, from, to)));
  };

  it('DOCE-EDITING-5.4 copies hard breaks within a paragraph and across paragraphs', () => {
    const doc = parseMarkup('<p>One<br>Two</p><p>Three<br>Four</p>');
    const view = viewOf(doc, [createClipboard(documentSchema)], 'One');
    for (const [last, expected] of [
      ['Two', 'One\nTwo'],
      ['Four', 'One\nTwo\nThree\nFour'],
    ] as const) {
      const selection = TextSelection.create(doc, at(doc, 'One'), at(doc, last, last.length));
      view.dispatch(view.state.tr.setSelection(selection));
      expect(view.serializeForClipboard(selection.content()).text).toBe(expected);
    }
    view.destroy();
  });

  it('DOCE-EDITING-5.4 separates words on either side of a hard break in a copied table cell', () => {
    const doc = parseMarkup(
      '<table><tr><td><p>One<br>Two</p></td><td><p>Three</p></td></tr></table>',
    );
    const selection = CellSelection.create(doc, at(doc, 'One') - 2, at(doc, 'Three') - 2);
    expect(copiedText(EditorState.create({ doc, selection }))).toBe('One Two\tThree');
  });

  it('DOCE-EDITING-5.4 carries heading and list numbers, one line for each block', () => {
    const state = select(at(doc, 'Scope'), at(doc, 'Inner', 5));
    expect(copiedText(state, { template }).split('\n')).toEqual([
      '1. Scope',
      'Body',
      '1.1. Detail',
      '3. Third',
      '4. Fourth',
      '• Point',
      '\t• Inner',
    ]);
    expect(copiedText(state).split('\n')[0]).toBe('Scope');
  });

  it('DOCE-EDITING-5.4 leaves the number off a block copied from its middle, or from within it', () => {
    expect(copiedText(select(at(doc, 'Scope', 2), at(doc, 'Body', 4)), { template })).toBe(
      'ope\nBody',
    );
    expect(copiedText(select(at(doc, 'Third'), at(doc, 'Third', 5)), { template })).toBe('Third');
  });

  it('DOCE-EDITING-5.4 keeps line breaks and mentions in text copied within or across paragraphs', () => {
    const message = read(
      paragraph(
        text('Dear '),
        { type: 'mention', attrs: { person: 'ada', label: 'Ada' } },
        { type: 'lineBreak' },
        text('Thanks!'),
      ),
      paragraph(text('From '), { type: 'mention', attrs: { person: 'grace' } }),
    );
    const view = viewOf(message, [createClipboard(documentSchema)], 'Dear');
    const copyThrough = (to: number) => {
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(message, at(message, 'Dear'), to)),
      );
      return view.serializeForClipboard(view.state.selection.content()).text;
    };
    expect(copyThrough(at(message, 'Thanks!', 7))).toBe('Dear @Ada\nThanks!');
    expect(copyThrough(at(message, 'From ', 6))).toBe('Dear @Ada\nThanks!\nFrom @grace');
    view.destroy();
  });

  it('DOCE-EDITING-5.4 turns line breaks in a merged cell into spaces and copies its text once', () => {
    const address = paragraph(
      text('Contact '),
      { type: 'mention', attrs: { person: 'ada', label: 'Ada' } },
      { type: 'lineBreak' },
      text('about '),
      {
        type: 'abbreviation',
        attrs: { entry: 'g1', abbreviation: 'Q4', expansion: 'Fourth quarter', display: 'short' },
      },
    );
    const table = read({
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            { type: 'tableCell', attrs: { rowspan: 2 }, content: [address] },
            { type: 'tableCell', content: [paragraph(text('Yes'))] },
          ],
        },
        { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph(text('No'))] }] },
      ],
    });
    const state = EditorState.create({
      doc: table,
      selection: CellSelection.create(table, at(table, 'No') - 2, at(table, 'Contact') - 2),
    });
    expect(copiedText(state)).toBe('Contact @Ada about Q4\tYes\n\tNo');
  });

  it('DOCE-EDITING-5.4 copies an ordered list beginning with zero', () => {
    const list = read({
      type: 'orderedList',
      attrs: { start: 0 },
      content: [item('First'), item('Second')],
    });
    const view = viewOf(list, [createClipboard(documentSchema)], 'First');
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(list, at(list, 'First'), at(list, 'Second', 6)),
      ),
    );
    expect(view.serializeForClipboard(view.state.selection.content()).text).toBe(
      '0. First\n1. Second',
    );
    view.destroy();
  });

  it('DOCE-EDITING-5.4 copies rectangular selection cells as rows of tab-separated cells without their neighbours', () => {
    const table = read({
      type: 'table',
      content: [
        ['a1', 'b1', 'c1'],
        ['a2', 'b2', 'c2'],
      ].map((cells) => ({
        type: 'tableRow',
        content: cells.map((value) => ({ type: 'tableCell', content: [paragraph(text(value))] })),
      })),
    });
    const view = viewOf(table, [createClipboard(documentSchema)], 'a1');
    for (const [first, last] of [
      ['b1', 'c2'],
      ['c2', 'b1'],
    ] as const) {
      view.dispatch(
        view.state.tr.setSelection(
          CellSelection.create(table, at(table, first) - 2, at(table, last) - 2),
        ),
      );
      expect(view.serializeForClipboard(view.state.selection.content()).text).toBe(
        'b1\tc1\nb2\tc2',
      );
    }
    view.destroy();
  });

  it('DOCE-EDITING-5.4 copies a merged cell in its first place, the places it covers empty', () => {
    const table = read({
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('a1', { colspan: 2 }), cell('c1')] },
        { type: 'tableRow', content: [cell('a2'), cell('b2'), cell('c2')] },
      ],
    });
    const state = EditorState.create({ doc: table });
    const selected = state.apply(
      state.tr.setSelection(CellSelection.create(table, at(table, 'a1') - 2, at(table, 'c2') - 2)),
    );
    expect(copiedText(selected).split('\n')).toEqual([
      'a1 a1 more\t\tc1 c1 more',
      'a2 a2 more\tb2 b2 more\tc2 c2 more',
    ]);
  });

  it('DOCE-EDITING-5.4 copies a list of contents as its rows, leaders as a tab', () => {
    const state = select(at(doc, 'Inner'), at(doc, 'Annex', 5), [createContents({ template })]);
    expect(copiedText(state, { template }).split('\n')).toEqual([
      '\t• Inner',
      '2. Annex\t1',
      '2. Annex',
    ]);
  });
});
