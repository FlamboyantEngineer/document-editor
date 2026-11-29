import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema, parseMarkup } from '../../../test/document-markup.js';
import { documentWithRegions } from '../../../test/pages-fixtures.js';
import { createBodySelection } from '../../engine/body-selection.js';
import { DEFAULT_SHORTCUTS } from '../../engine/shortcuts.js';
import { documentRegions } from '../../model/index.js';
import { createEditorContext } from './editor-context.js';
import { DEFAULT_EDITOR_LABELS } from './editor-labels.js';
import { isMarkActive, listItems } from './format-items.js';

const strong = documentSchema.marks.strong;

// A state with `from` to `to` selected in a paragraph of `markup`.
function selected(markup: string, from: number, to: number) {
  const doc = parseMarkup(markup);
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, to) });
}

describe('format buttons', () => {
  it('DOCE-EDITING-2.6 applies and lifts numbered or bulleted lists across all selected bodies', () => {
    const doc = documentWithRegions('First', 'Last');
    const selection = createBodySelection(doc);
    if (!selection) throw new Error('Missing body selection');
    let state = EditorState.create({ doc, selection });
    const context = () => ({
      ...createEditorContext(null, state, { editable: true, labels: DEFAULT_EDITOR_LABELS }),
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
    const [first, last] = documentRegions(doc, new Set(['content']));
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
});
