import { history, redo, undo } from 'prosemirror-history';
import { Fragment, Slice } from 'prosemirror-model';
import { type Command, EditorState, Selection, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { documentWithRegions } from '../../test/pages-fixtures.js';
import { listDocumentRegions, readDocumentFile, writeDocumentFile } from '../model/index.js';
import { bodyReplacement } from './body-selection.js';
import { createDocumentEditing } from './document-editing.js';
import { selectBody } from './editing-commands.js';
import { withElementIds } from './element-ids.js';
import { suggestTransaction } from './suggestions.js';

function run(state: EditorState, command: Command) {
  let next = state;
  expect(
    command(state, (tr) => {
      next = state.apply(tr);
    }),
  ).toBe(true);
  return next;
}

const paragraph = (value: string) => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

function storedExample() {
  return readDocumentFile(
    {
      formatVersion: 1,
      sections: ['first', 'second'].map((name) => ({
        name,
        id: name,
        header: { content: [paragraph(name + ' heading')] },
        footer: { content: [paragraph(name + ' footing')] },
        content: [paragraph(name)],
      })),
    },
    documentSchema,
  ).doc;
}

function selected() {
  const doc = storedExample();
  const state = EditorState.create({ doc, plugins: [history()] });
  return run(state, selectBody);
}

describe('DOCE-EDITING-2.6 Select All in document bodies', () => {
  it('takes only whole body blocks from multiple sections, including nested blocks and atoms', () => {
    const doc = documentWithRegions('One', 'Two');
    const state = EditorState.create({ doc });
    const bodies = listDocumentRegions(doc, new Set(['content']));
    const [first] = bodies;
    if (!first) throw new Error('Missing first body');
    const rich = doc.type.schema.node('bullet_list', null, [
      doc.type.schema.node('list_item', null, first.node.content),
    ]);
    const at = first.pos + 1;
    const richDoc = state.tr.replaceWith(at, at + first.node.content.size, [
      documentSchema.node('page_break'),
      rich,
    ]).doc;
    const selection = run(
      EditorState.create({ doc: richDoc, selection: Selection.near(richDoc.resolve(at + 2)) }),
      selectBody,
    ).selection;
    expect(
      selection.ranges.map(({ $from, $to }) => [$from.parent.type.name, $to.parent.type.name]),
    ).toEqual([
      ['page_content', 'page_content'],
      ['page_content', 'page_content'],
    ]);
    const slice = selection.content();
    expect(slice.openStart).toBe(0);
    expect(slice.openEnd).toBe(0);
    expect(slice.content.content.map((node) => node.type.name)).toEqual([
      'page_break',
      'bullet_list',
      'paragraph',
    ]);
    expect(slice.content.textBetween(0, slice.content.size, '\n')).toBe('One\nTwo');
  });

  it.each(['delete', 'type', 'inline paste', 'closed block paste', 'open block paste'])(
    'preserves section identities and chrome on %s, places the caret in the first body and undoes once',
    (command) => {
      const state = selected();
      const schema = state.schema;
      const withText = (name: string, value: string) =>
        schema.node(name, null, [schema.text(value)]);
      const rich = [withText('heading', 'Alpha'), withText('paragraph', 'Beta')];
      const tr = state.tr;
      if (command === 'delete') tr.deleteSelection();
      if (command === 'type') tr.insertText('Replacement');
      if (command === 'inline paste')
        tr.replaceSelection(
          new Slice(Fragment.from(schema.text('Pasted', [schema.mark('strong')])), 0, 0),
        );
      if (command === 'closed block paste')
        tr.replaceSelection(new Slice(Fragment.fromArray(rich), 0, 0));
      if (command === 'open block paste')
        tr.replaceSelection(new Slice(Fragment.fromArray(rich), 1, 1));
      const after = state.apply(tr);
      after.doc.check();
      const file = writeDocumentFile(after.doc);
      const initial = writeDocumentFile(state.doc);
      for (const [i, section] of file.sections.entries()) {
        expect({ ...section, content: [] }).toEqual({ ...initial.sections[i], content: [] });
      }
      expect(file.sections).toHaveLength(2);
      expect(file.sections[1]?.content).toEqual([]);
      const [first, second] = listDocumentRegions(after.doc, new Set(['content']));
      if (!first || !second) throw new Error('Missing sections');
      expect(second.node.content.eq(Fragment.from(schema.node('paragraph')))).toBe(true);
      const bodyText = first.node.textContent;
      expect(bodyText).toBe(
        command === 'delete'
          ? ''
          : command === 'type'
            ? 'Replacement'
            : command === 'inline paste'
              ? 'Pasted'
              : 'AlphaBeta',
      );
      if (command === 'inline paste')
        expect(first.node.firstChild?.firstChild?.marks[0]?.type.name).toBe('strong');
      if (command === 'closed block paste')
        expect(first.node.content.content.map((n) => n.type.name)).toEqual([
          'heading',
          'paragraph',
        ]);
      expect(after.selection.empty).toBe(true);
      expect(after.selection.from).toBe(first.pos + first.node.nodeSize - 2);
      const undone = run(after, undo);
      expect(writeDocumentFile(undone.doc)).toEqual(initial);
      expect(undone.selection.eq(state.selection)).toBe(true);
      expect(run(undone, redo).doc.eq(after.doc)).toBe(true);
    },
  );

  it('keeps the scope on mapping, bookmark and JSON restoration', () => {
    const state = selected();
    const $first = state.selection.$from;
    const changed = state.tr.insert($first.pos + 1, state.schema.text('new '));
    const mapped = [
      changed.selection,
      state.selection.getBookmark().map(changed.mapping).resolve(changed.doc),
      Selection.fromJSON(changed.doc, state.selection.toJSON()),
    ];
    for (const selection of mapped) {
      expect(selection).toBeInstanceOf(Selection);
      expect(selection.toJSON()).toEqual({ type: 'document-body' });
      expect(selection.ranges).toHaveLength(2);
      expect(
        selection.content().content.textBetween(0, selection.content().content.size, '\n'),
      ).toBe('new first\nsecond');
    }
  });

  it('replaces current body ranges after a preceding step, and tags only a standalone replacement', () => {
    const state = selected();
    const $first = state.selection.$from;
    const composed = state.tr.insert($first.pos + 1, state.schema.text('longer first body'));
    state.selection.replace(composed, Slice.empty);
    expect(
      listDocumentRegions(composed.doc, new Set(['content'])).map(({ node }) => node.textContent),
    ).toEqual(['', '']);
    expect(bodyReplacement(composed)).toBeUndefined();
    const standalone = state.tr.insertText('replacement');
    expect(bodyReplacement(standalone)?.content.firstChild?.text).toBe('replacement');
    standalone.insertText(' next');
    expect(bodyReplacement(standalone)).toBeUndefined();
  });

  it('retains representable suggestions when changing text in two paragraphs', () => {
    const state = selected();
    const suggested = suggestTransaction(state.tr.insertText('replacement'), state, {
      author: 'writer',
    });
    if (!suggested) throw new Error('Expected a suggested replacement');
    const first = writeDocumentFile(suggested.doc).sections[0]?.content[0];
    expect(first?.content?.map((node) => [node.text, node.marks?.[0]?.type])).toEqual([
      ['first', 'deletion'],
      ['replacement', 'insertion'],
    ]);
    const second = writeDocumentFile(suggested.doc).sections[1]?.content[0];
    expect(second?.content?.map((node) => [node.text, node.marks?.[0]?.type])).toEqual([
      ['second', 'deletion'],
    ]);
  });

  it('removes the footnotes of deleted markers and restores their text and sections on undo', () => {
    const stored = writeDocumentFile(storedExample());
    for (const section of stored.sections)
      section.content.push({
        type: 'paragraph',
        content: [
          {
            type: 'footnote',
            attrs: { id: 'note-' + String(section.id) },
            content: [{ type: 'text', text: 'A note for ' + String(section.id) }],
          },
        ],
      });
    const doc = withElementIds(readDocumentFile(stored, documentSchema).doc);
    const state = run(
      EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) }),
      selectBody,
    );
    const next = state.apply(state.tr.insertText('replacement'));
    expect(
      listDocumentRegions(next.doc, new Set(['footnotes'])).map(({ node }) => node.childCount),
    ).toEqual([0, 0]);
    expect(writeDocumentFile(run(next, undo).doc)).toEqual(writeDocumentFile(doc));
  });

  it('keeps Select All inside a single header, and scopes a single body', () => {
    const doc = documentWithRegions('One');
    const state = EditorState.create({ doc });
    const [header] = listDocumentRegions(doc, new Set(['header']));
    if (!header) throw new Error('Missing header');
    const region = run(
      state.apply(state.tr.setSelection(TextSelection.create(doc, header.pos + 2))),
      selectBody,
    );
    expect(region.selection).toBeInstanceOf(TextSelection);
    expect(region.doc.textBetween(region.selection.from, region.selection.to)).toBe(
      header.node.textContent,
    );
    const [body] = listDocumentRegions(doc, new Set(['content']));
    if (!body) throw new Error('Missing body');
    const all = run(
      state.apply(state.tr.setSelection(TextSelection.create(doc, body.pos + 2))),
      selectBody,
    );
    expect(all.selection.toJSON()).toEqual({ type: 'document-body' });
    expect(
      all.selection.content().content.textBetween(0, all.selection.content().content.size),
    ).toBe('One');
  });
});
