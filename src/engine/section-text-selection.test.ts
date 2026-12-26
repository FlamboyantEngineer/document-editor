import { history, redo, undo } from 'prosemirror-history';
import { Fragment, type Node, Schema, Slice } from 'prosemirror-model';
import { EditorState, Selection, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { clipboardEvent } from '../../test/clipboard-events.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import {
  listDocumentRegions,
  readDocumentFile,
  type StoredNode,
  writeDocumentFile,
} from '../model/index.js';
import { replacedBodySelection } from './body-selection.js';
import { bodySelectionView } from './body-selection-view.js';
import { createDocumentEditing, createDocumentKeys } from './document-editing.js';
import { selectBody } from './editing-commands.js';
import { withElementIds } from './element-ids.js';

installEditorDom();

const p = (text: string, id: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text, marks: [{ type: 'italic' }] }],
});
const list = (child: StoredNode): StoredNode => ({
  type: 'bulletList',
  content: [{ type: 'listItem', content: [child] }],
});
function example(first = p('prefixSTART', 'aaaa0001'), last = p('ENDsuffix', 'aaaa0003')) {
  return readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: 'first',
          id: 'aaaa0010',
          content: [p('Before', 'aaaa0000'), first, p('drop end', 'aaaa0004')],
        },
        { name: 'middle', id: 'aaaa0020', content: [p('all gone', 'aaaa0002')] },
        {
          name: 'last',
          id: 'aaaa0030',
          content: [p('drop beginning', 'aaaa0005'), last, p('After', 'aaaa0006')],
        },
      ].map((s, i) => ({
        ...s,
        header: { content: [p('head' + i, 'head')] },
        footer: { content: [p('foot' + i, 'foot')] },
      })),
    },
    schema,
  ).doc;
}

function textAt(doc: Node, text: string) {
  let result = -1;
  doc.descendants((node, pos) => {
    if (result < 0 && node.isText && node.text?.includes(text))
      result = pos + node.text.indexOf(text);
    return result < 0;
  });
  if (result < 0) throw new Error('Missing text ' + text);
  return result;
}

function select(doc: Node, backward = false) {
  const from = textAt(doc, 'START');
  const to = textAt(doc, 'END') + 3;
  const tr = (state: EditorState) =>
    state.tr.setSelection(TextSelection.create(doc, backward ? to : from, backward ? from : to));
  const state = EditorState.create({ doc, plugins: [history(), bodySelectionView()] });
  return state.apply(tr(state));
}

const metadata = (doc: Node) =>
  writeDocumentFile(doc).sections.map(({ content, ...attrs }) => attrs);

function texts(doc: Node) {
  return listDocumentRegions(doc, new Set(['content'])).map((r) => r.node.textContent);
}

const table = (row: StoredNode[]): StoredNode => ({
  type: 'table',
  content: [{ type: 'caption' }, { type: 'tableRow', content: row }],
});

describe('DOCE-EDITING-2.6 partial body selections spanning sections', () => {
  it.each([false, true])(
    'keeps clipped ranges and the original selection direction, backward=%s',
    (backward) => {
      const state = select(example(), backward);
      const selection = state.selection;
      expect(selection).toBeInstanceOf(TextSelection);
      expect(selection.anchor > selection.head).toBe(backward);
      expect(selection.ranges).toHaveLength(3);
      expect(selection.from).toBe(textAt(state.doc, 'START'));
      expect(selection.to).toBe(textAt(state.doc, 'END') + 3);
      const restored = Selection.fromJSON(state.doc, selection.toJSON());
      expect(restored.eq(selection)).toBe(true);
      expect(restored.ranges).toHaveLength(3);
      const change = state.tr.insertText('x', textAt(state.doc, 'Before'));
      expect(
        selection.getBookmark().map(change.mapping).resolve(change.doc).eq(change.selection),
      ).toBe(true);
    },
  );
  it.each([false, true])(
    'keeps prefix, marked suffix, sections and undo with backward=%s',
    (backward) => {
      const state = select(example(), backward);
      for (const replacement of ['', 'new']) {
        const tr = state.tr.insertText(replacement);
        expect(replacedBodySelection(tr)).toBe(true);
        const next = state.apply(tr);
        expect(texts(next.doc)).toEqual(['Beforeprefix' + replacement, '', 'suffixAfter']);
        const actual = writeDocumentFile(next.doc);
        const original = writeDocumentFile(state.doc);
        expect(actual.sections.map(({ content, ...attrs }) => attrs)).toEqual(
          original.sections.map(({ content, ...attrs }) => attrs),
        );
        expect(actual.sections[2]?.content[0]).toEqual(p('suffix', 'aaaa0003'));
        expect(next.selection.head).toBe(textAt(next.doc, 'prefix') + 6 + replacement.length);
        expect(next.selection.empty).toBe(true);
        let restored = next;
        expect(
          undo(next, (tr) => {
            restored = next.apply(tr);
          }),
        ).toBe(true);
        expect(restored.doc.eq(state.doc)).toBe(true);
        expect(restored.selection.eq(state.selection)).toBe(true);
        expect(redo(restored, (tr) => expect(restored.apply(tr).doc.eq(next.doc)).toBe(true))).toBe(
          true,
        );
      }
    },
  );
  it('fits a marked open paste in the first list and retains the end list and its unselected text', () => {
    const state = select(
      example(list(p('prefixSTART', 'aaaa0001')), list(p('ENDsuffix', 'aaaa0003'))),
    );
    const one = schema.node('paragraph', null, schema.text('one', [schema.mark('strong')]));
    const two = schema.node('paragraph', null, schema.text('two'));
    const next = state.apply(
      state.tr.replaceSelection(new Slice(Fragment.fromArray([one, two]), 1, 1)),
    );
    expect(texts(next.doc)).toEqual(['Beforeprefixonetwo', '', 'suffixAfter']);
    const file = writeDocumentFile(next.doc);
    expect(file.sections[0]?.content[1]?.type).toBe('bulletList');
    expect(file.sections[2]?.content[0]).toEqual(list(p('suffix', 'aaaa0003')));
    expect(next.selection.head).toBe(textAt(next.doc, 'two') + 3);
    next.doc.check();
  });
  it('retains unselected table cell content, marks and following blocks', () => {
    const cell = (value: string, id: string): StoredNode => ({
      type: 'tableCell',
      content: [p(value, id)],
    });
    const doc = example(
      table([cell('unselected', '0000aaa1'), cell('prefixSTART', 'aaaa0001')]),
      table([cell('ENDsuffix', 'aaaa0003'), cell('unselected', '0000aaa2')]),
    );
    const previous = select(doc, true);
    const next = previous.apply(previous.tr.insertText('X'));
    expect(texts(next.doc)).toEqual(['BeforeunselectedprefixX', '', 'suffixunselectedAfter']);
    const file = writeDocumentFile(next.doc);
    expect(file.sections[2]?.content[0]?.content?.at(-1)?.content?.at(-1)?.content).toEqual([
      p('unselected', '0000aaa2'),
    ]);
    expect(file.sections[0]?.content[1]?.content?.at(-1)?.content?.[0]?.content).toEqual([
      p('unselected', '0000aaa1'),
    ]);
    expect(next.selection.head).toBe(textAt(next.doc, 'prefixX') + 7);
    next.doc.check();
  });

  it.each([false, true])(
    'DOCE-EDITING-2.6 pastes a table across sections with a cell endpoint, backward=%s',
    (backward) => {
      const last = table([{ type: 'tableCell', content: [p('ENDsuffix', 'aaaa0003')] }]);
      const selected = select(withElementIds(example(undefined, last)), backward);
      const state = selected.reconfigure({ plugins: createDocumentEditing(schema) });
      const view = new EditorView(null, { state });
      try {
        view.pasteText('', clipboardEvent());
        expect(view.state.doc.eq(state.doc)).toBe(true);
        expect(view.state.selection.eq(state.selection)).toBe(true);
        view.pasteHTML('<table><tr><td>Pasted</td></tr></table>', clipboardEvent());
        expect(texts(view.state.doc)).toEqual(['BeforeprefixPasted', '', 'suffixAfter']);
        const [first] = listDocumentRegions(view.state.doc, new Set(['content']));
        expect(first?.node.lastChild?.type.name).toBe('table_figure');
        expect(undo(view.state, view.dispatch)).toBe(true);
        expect(view.state.doc.eq(state.doc)).toBe(true);
        expect(view.state.selection.eq(state.selection)).toBe(true);
      } finally {
        view.destroy();
      }
    },
  );

  it.each(['Backspace', 'Delete'] as const)(
    'DOCE-EDITING-2.6 DOCE-EDITING-2.10 %s from a table cell into another section keeps all section regions',
    (key) => {
      const first = table([{ type: 'tableCell', content: [p('prefixSTART', 'aaaa0001')] }]);
      const selected = select(example(first), true);
      const command = createDocumentKeys(schema)[key];
      let next = selected;
      expect(command?.(selected, (tr) => (next = selected.apply(tr)))).toBe(true);
      expect(texts(next.doc)).toEqual(['Beforeprefix', '', 'suffixAfter']);
      expect(metadata(next.doc)).toEqual(metadata(selected.doc));
      expect(next.selection.from).toBe(textAt(next.doc, 'prefix') + 6);
      let restored = next;
      expect(undo(next, (tr) => (restored = next.apply(tr)))).toBe(true);
      expect(restored.doc.eq(selected.doc)).toBe(true);
      expect(restored.selection.eq(selected.selection)).toBe(true);
      expect(redo(restored, (tr) => expect(restored.apply(tr).doc.eq(next.doc)).toBe(true))).toBe(
        true,
      );
    },
  );

  it('keeps loose top-level blocks inside the selected span in step with copy and cut', () => {
    const sample = example();
    const loose = schema.node('paragraph', null, schema.text('Loose block'));
    const doc = sample.copy(
      Fragment.fromArray([sample.child(0), loose, sample.child(1), sample.child(2)]),
    );
    const state = select(doc);
    const slice = state.selection.content();
    expect(slice.content.textBetween(0, slice.content.size, '\n')).toContain('Loose block');
    const next = state.apply(state.tr.deleteSelection());
    expect(next.doc.childCount).toBe(3);
    expect(texts(next.doc)).toEqual(['Beforeprefix', '', 'suffixAfter']);
  });
  it.each(['horizontal_rule', 'page_break'])('keeps a pasted %s when typing at its end', (kind) => {
    const state = select(example());
    let full = state;
    selectBody(state, (tr) => {
      full = state.apply(tr);
    });
    for (const initial of [state, full]) {
      const atom = schema.node(kind);
      const next = initial.apply(initial.tr.replaceSelection(new Slice(Fragment.from(atom), 0, 0)));
      expect(next.selection.empty).toBe(true);
      let restored = next;
      expect(
        undo(next, (tr) => {
          restored = next.apply(tr);
        }),
      ).toBe(true);
      expect(restored.doc.toJSON()).toEqual(initial.doc.toJSON());
      expect(restored.selection.eq(initial.selection)).toBe(true);
      let reapplied = restored;
      expect(
        redo(restored, (tr) => {
          reapplied = restored.apply(tr);
        }),
      ).toBe(true);
      expect(reapplied.doc.toJSON()).toEqual(next.doc.toJSON());
      expect(reapplied.selection.toJSON()).toEqual(next.selection.toJSON());
      const typed = reapplied.apply(reapplied.tr.insertText('next'));
      const [first] = listDocumentRegions(typed.doc, new Set(['content']));
      const blocks = first?.node.children ?? [];
      const index = blocks.findIndex((n) => n.type === atom.type);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(blocks[index + 1]?.textContent).toBe('next');
      expect(typed.doc.childCount).toBe(3);
      typed.doc.check();
    }
  });
  it('provides a following editable paragraph where a schema disables body gap cursors', () => {
    const bodySpec = schema.spec.nodes.get('page_content');
    if (!bodySpec) throw new Error('Missing body');
    const hostSchema = new Schema({
      nodes: schema.spec.nodes.update('page_content', { ...bodySpec, allowGapCursor: false }),
      marks: schema.spec.marks,
    });
    const state = select(hostSchema.nodeFromJSON(example().toJSON()));
    const next = state.apply(state.tr.replaceSelectionWith(hostSchema.node('horizontal_rule')));
    const [first] = listDocumentRegions(next.doc, new Set(['content']));
    expect(first?.node.children.slice(-2).map((n) => n.type.name)).toEqual([
      'horizontal_rule',
      'paragraph',
    ]);
    expect(next.selection.$from.parent.type.name).toBe('paragraph');
    const typed = next.apply(next.tr.insertText('next'));
    expect(texts(typed.doc)[0]).toBe('Beforeprefixnext');
    let previous = next;
    expect(
      undo(next, (tr) => {
        previous = next.apply(tr);
      }),
    ).toBe(true);
    expect(
      redo(previous, (tr) => {
        const again = previous.apply(tr);
        expect(again.selection.eq(next.selection)).toBe(true);
      }),
    ).toBe(true);
  });
});
