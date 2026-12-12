import { joinBackward, splitBlock } from 'prosemirror-commands';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { liftListItem, wrapInList } from 'prosemirror-schema-list';
import { type Command, EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import {
  countElementIds,
  countOf,
  countsAfter,
  type ElementIdCounts,
  forEachStoredElement,
  validId,
} from './element-id-counts.js';
import { createElementIds, withElementIds } from './element-ids.js';

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

const read = (...content: StoredNode[]) =>
  withElementIds(
    readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc,
  );

// Whether the kept counts read as a fresh count of the document does, for every id it holds.
function expectCounted(counts: ElementIdCounts, doc: ProseMirrorNode): void {
  const fresh = countElementIds(doc);
  const ids: string[] = [];
  forEachStoredElement(doc, (node) => {
    const id = validId(node);
    if (id) ids.push(id);
  });
  expect(ids.length).toBeGreaterThan(0);
  expect(ids.map((id) => countOf(counts, id))).toEqual(ids.map((id) => countOf(fresh, id)));
}

// The caret at the end of the block whose text is `text`.
function caretAt(state: EditorState, text: string): EditorState {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === text) at = pos + node.nodeSize - 1;
    return at < 0;
  });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
}

function tableState() {
  const doc = read({
    type: 'table',
    content: [
      {
        type: 'tableRow',
        content: ['One', 'Two'].map((text) => ({
          type: 'tableCell',
          content: [paragraph(text)],
        })),
      },
    ],
  });
  return EditorState.create({ doc, plugins: [createElementIds()] });
}

describe('ElementIdCounts', () => {
  it('DOCE-EDITING-1.9 keeps an untouched cell’s id when its paragraph is copied into an earlier cell', () => {
    const state = tableState();
    const { doc } = state;
    const first = caretAt(state, 'One').selection.$from;
    const source = caretAt(state, 'Two').selection.$from;
    const copy = state.tr.replaceWith(first.before(), first.after(), source.parent);
    const changed = state.applyTransaction(copy);
    const inserted = changed.state.doc.resolve(first.before() + 1).parent;
    const original = changed.state.doc.resolve(source.pos).parent;
    expect(inserted.content.eq(source.parent.content)).toBe(true);
    expect(validId(inserted)).not.toBeNull();
    expect(validId(inserted)).not.toBe(validId(source.parent));
    expect(original.eq(source.parent)).toBe(true);
    let counts = countElementIds(doc);
    for (const tr of changed.transactions) counts = countsAfter(counts, tr);
    expectCounted(counts, changed.state.doc);
  });

  it('DOCE-EDITING-1.9 assigns ids once when a change edits both the table and one of its cells', () => {
    const state = tableState();
    const { $from } = caretAt(state, 'One').selection;
    const table = $from.before(-3);
    const tr = state.tr.split($from.pos).setNodeMarkup(table, null, $from.node(-3).attrs);
    const changed = state.applyTransaction(tr);
    const original = changed.state.doc.resolve($from.pos).parent;
    const added = changed.state.doc.resolve($from.pos + 2).parent;
    expect(original.eq($from.parent)).toBe(true);
    expect(validId(added)).not.toBeNull();
    expect(validId(added)).not.toBe(validId(original));
    expect(changed.transactions.flatMap((each) => each.steps)).toHaveLength(3);
  });

  it('DOCE-EDITING-1.9 counts each id as blocks are wrapped, unwrapped, split, joined and retyped', () => {
    const { nodes } = documentSchema;
    const list = nodes.bullet_list;
    const item = nodes.list_item;
    const heading = nodes.heading;
    if (!list || !item || !heading) throw new Error('The schema has lists and headings');
    let state = EditorState.create({
      doc: read(paragraph('One'), paragraph('Two'), paragraph('Three')),
    });
    let counts = countElementIds(state.doc);
    const run = (command: Command) => {
      let made: Transaction | null = null;
      expect(
        command(state, (tr) => {
          made = tr;
        }),
      ).toBe(true);
      const tr: Transaction | null = made;
      if (!tr) throw new Error('The command made a change');
      counts = countsAfter(counts, tr);
      state = state.apply(tr);
      expectCounted(counts, state.doc);
    };
    const from = caretAt(state, 'One').selection.$from.start();
    const to = caretAt(state, 'Three').selection.to;
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
    run(wrapInList(list));
    run(liftListItem(item));
    state = caretAt(state, 'Two');
    run(splitBlock);
    run(joinBackward);
    run((current, dispatch) => {
      const { from } = current.selection;
      dispatch?.(current.tr.setBlockType(from, from, heading, { level: 2 }));
      return true;
    });
    run((current, dispatch) => {
      const copy = current.doc.firstChild;
      dispatch?.(current.tr.insert(current.doc.content.size, copy ?? []));
      return true;
    });
  });
});
