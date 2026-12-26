import { joinBackward } from 'prosemirror-commands';
import { sinkListItem } from 'prosemirror-schema-list';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema, parseMarkup } from '../../../test/document-markup.js';
import { documentWithRegions } from '../../../test/pages-fixtures.js';
import { createBodySelection } from '../../engine/body-selection.js';
import { keptByShape } from '../../engine/shape-kept.js';
import { DEFAULT_SHORTCUTS } from '../../engine/shortcuts.js';
import { listDocumentRegions } from '../../model/index.js';
import { createEditorContext } from './editor-context.js';
import { DEFAULT_EDITOR_LABELS } from './editor-labels.js';
import { isMarkActive, listCommand, listItems } from './format-items.js';

const strong = documentSchema.marks.strong;

// A state with `from` to `to` selected in a paragraph of `markup`.
function selected(markup: string, from: number, to: number) {
  const doc = parseMarkup(markup);
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, to) });
}

describe('format buttons', () => {
  it('DOCE-EDITING-2.6 DOCE-EDITING-2.1 DOCE-EDITING-7.1 applies and lifts numbered or bulleted lists across all selected bodies', () => {
    const doc = documentWithRegions('First', 'Last');
    const selection = createBodySelection(doc);
    if (!selection) throw new Error('Missing body selection');
    let state = EditorState.create({ doc, selection });
    const context = () => ({
      ...createEditorContext(null, state, { isEditable: true, labels: DEFAULT_EDITOR_LABELS }),
      run: (command: Command) =>
        command(state, (tr) => {
          state = state.apply(tr);
        }),
    });
    for (const button of listItems(documentSchema, DEFAULT_EDITOR_LABELS, DEFAULT_SHORTCUTS)) {
      if (button.kind !== 'button') throw new Error('Expected list button');
      button.run(context());
      expect(button.isPressed?.(context())).toBe(true);
      button.run(context());
      expect(button.isPressed?.(context())).toBe(false);
      expect(state.doc.eq(doc)).toBe(true);
    }
  });

  it('DOCE-EDITING-2.6 checks every selected body for an active mark, excluding headers', () => {
    const doc = documentWithRegions('First', 'Last');
    const selection = createBodySelection(doc);
    if (!selection || !strong) throw new Error('Missing selection or mark');
    const start = EditorState.create({ doc, selection });
    const [first, last] = listDocumentRegions(doc, new Set(['content']));
    if (!first || !last) throw new Error('Missing body');
    const mark = strong.create();
    const firstBold = start.apply(
      start.tr.addMark(first.pos + 1, first.pos + first.node.nodeSize - 1, mark),
    );
    expect(isMarkActive(firstBold, strong)).toBe(false);
    const bothBold = firstBold.apply(
      firstBold.tr.addMark(last.pos + 1, last.pos + last.node.nodeSize - 1, mark),
    );
    expect(isMarkActive(bothBold, strong)).toBe(true);
  });

  it('DOCE-EDITOR-4.1 presses a format over a range only when all of its text has it', () => {
    if (!strong) throw new Error('No strong mark.');
    // "Bold plain": positions 1 to 5 are bold, 6 to 11 plain.
    expect(isMarkActive(selected('<p><strong>Bold</strong> plain</p>', 1, 5), strong)).toBe(true);
    expect(isMarkActive(selected('<p><strong>Bold</strong> plain</p>', 1, 8), strong)).toBe(false);
    expect(isMarkActive(selected('<p><strong>Bold</strong> plain</p>', 6, 11), strong)).toBe(false);
  });

  it('DOCE-EDITOR-4.1 presses a format at a caret by the marks the next typing takes', () => {
    if (!strong) throw new Error('No strong mark.');
    expect(isMarkActive(selected('<p><strong>Bold</strong> plain</p>', 3, 3), strong)).toBe(true);
    const state = selected('<p><strong>Bold</strong> plain</p>', 8, 8);
    expect(isMarkActive(state, strong)).toBe(false);
    expect(isMarkActive(state.apply(state.tr.addStoredMark(strong.create())), strong)).toBe(true);
  });

  it('DOCE-EDITOR-4.1 keeps the list buttons answering as their commands do, through edits and caret moves', () => {
    const { bullet_list: bullets, ordered_list: numbers, list_item: item } = documentSchema.nodes;
    if (!bullets || !numbers || !item) throw new Error('No lists.');
    const lists = [bullets, numbers].map((type) => ({
      plain: listCommand(type, item),
      kept: keptByShape(listCommand(type, item)),
    }));
    let state = EditorState.create({
      doc: parseMarkup(
        '<h2>Title here</h2><p>First para text</p>' +
          '<ul><li><p>One item</p><ul><li><p>Nested first</p></li></ul></li><li><p>Two item</p></li></ul>' +
          '<p>Middle para</p><ol><li><p>Ordered one</p></li></ol>' +
          '<table><tbody><tr><td><p>Cell text</p></td><td><p>Other cell</p></td></tr></tbody></table>' +
          '<p>Last para</p>',
      ),
    });
    const answers = new Set<boolean>();
    const expectSame = () => {
      for (const { plain, kept } of lists) {
        const answer = plain(state);
        const block = state.selection.$from.parent.textBetween(
          0,
          state.selection.$from.parent.content.size,
        );
        expect(kept(state), block).toBe(answer);
        answers.add(answer);
      }
    };
    // Where a text ends, or starts, in the document.
    const at = (text: string, start = false) => {
      let found = -1;
      state.doc.descendants((node, pos) => {
        const index = node.isText ? (node.text ?? '').indexOf(text) : -1;
        if (found < 0 && index >= 0) found = pos + index + (start ? 0 : text.length);
        return found < 0;
      });
      if (found < 0) throw new Error(`No ${text}.`);
      return found;
    };
    const caret = (text: string, start = false) => {
      state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at(text, start))));
      expectSame();
    };
    const type = (letters: string) => {
      for (const letter of letters) {
        state = state.apply(state.tr.insertText(letter));
        expectSame();
      }
    };
    const run = (command: Command) => {
      command(state, (tr) => {
        state = state.apply(tr);
      });
      expectSame();
    };
    for (const text of [
      'First para',
      'Title',
      'One item',
      'Nested first',
      'Cell text',
      'Ordered',
    ]) {
      caret(text);
      type('xy');
    }
    // Within a block, then across blocks.
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, at('First', true), at('para'))),
    );
    expectSame();
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, at('First', true), at('Middle'))),
    );
    expectSame();
    caret('Middle para');
    run((current, dispatch) => Boolean(dispatch?.(current.tr.split(current.selection.from))));
    type('z');
    const [bulleted] = lists;
    if (!bulleted) throw new Error('No bullets.');
    caret('Last para');
    run(bulleted.plain);
    type('q');
    run(bulleted.plain);
    caret('Two item');
    run(sinkListItem(item));
    type('w');
    caret('Ordered', true);
    run(joinBackward);
    type('e');
    caret('Two item', true);
    run(joinBackward);
    expect(answers).toEqual(new Set([true, false]));
  });
});
