import { EditorState, Selection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { documentSchema, parseMarkup } from '../../../test/document-markup.js';
import { menuItem } from '../../../test/menu-entries.js';
import { createEditorContext } from './editor-context.js';
import { DEFAULT_EDITOR_LABELS } from './editor-labels.js';
import { layoutEntries, layoutItem } from './layout-items.js';

let view: EditorView | null = null;
afterEach(() => view?.destroy());

function contextFor(html: string) {
  const doc = parseMarkup(html);
  const state = EditorState.create({ doc, selection: Selection.atStart(doc) });
  view = new EditorView(document.createElement('div'), { state });
  const current = view;
  return (isSuggesting = false) =>
    createEditorContext(current, current.state, {
      isEditable: true,
      isSuggesting,
      labels: DEFAULT_EDITOR_LABELS,
    });
}

const entry = menuItem;

describe('the layout menu', () => {
  it('DOCE-EDITOR-4.13 inserts a layout section of a preset, then offers its actions', () => {
    const context = contextFor('<p></p>');
    let entries = layoutEntries(context());
    expect(entry(entries, 'layout-section-remove').isDisabled).toBe(true);
    entry(entries, 'layout-thirds').onAction?.();
    const section = view?.state.doc.firstChild;
    expect(section?.type.name).toBe('layout_section');
    expect(section?.attrs.preset).toBe('thirds');
    entries = layoutEntries(context());
    expect(entry(entries, 'layout-thirds').isSelected).toBe(true);
    expect(entry(entries, 'layout-section-remove').isDisabled).toBe(false);
    entry(entries, 'layout-halves').onAction?.();
    expect(view?.state.doc.firstChild?.attrs.preset).toBe('halves');
    // Removing the only block leaves an empty one-column section in its place.
    entry(layoutEntries(context()), 'layout-section-remove').onAction?.();
    expect(view?.state.doc.firstChild?.attrs.preset).toBe('single');
  });

  it('DOCE-EDITOR-4.13 holds back moving a section and taking columns away while suggesting', () => {
    const context = contextFor('<p></p>');
    entry(layoutEntries(context()), 'layout-halves').onAction?.();
    entry(layoutEntries(context()), 'layout-section-below').onAction?.();
    const suggesting = layoutEntries(context(true));
    for (const id of ['layout-single', 'layout-section-up']) {
      expect(entry(suggesting, id), id).toMatchObject({
        isDisabled: true,
        description: DEFAULT_EDITOR_LABELS.reasonSuggesting,
      });
    }
    for (const id of ['layout-halves', 'layout-thirds', 'layout-section-below']) {
      expect(entry(suggesting, id).isDisabled, id).toBe(false);
    }
    // Not suggesting, the same entries run.
    expect(entry(layoutEntries(context()), 'layout-section-up').isDisabled).toBe(false);
    expect(entry(layoutEntries(context()), 'layout-single').isDisabled).toBe(false);
  });

  it('DOCE-EDITOR-4.13 shows the menu while the schema has layout sections', () => {
    const item = layoutItem(DEFAULT_EDITOR_LABELS);
    expect(item.isVisible?.(contextFor('<p></p>')())).toBe(
      Boolean(documentSchema.nodes.layout_section),
    );
  });
});
