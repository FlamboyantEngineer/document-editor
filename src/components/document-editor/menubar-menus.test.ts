import { EditorState } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { createEditLock } from '../../engine/index.js';
import { createEditorContext } from './editor-context.js';
import { DEFAULT_EDITOR_LABELS } from './editor-labels.js';
import { menubarMenus } from './menubar-menus.js';

function zoomEntries(value: number, levels: readonly number[]) {
  const onChange = vi.fn<(zoom: number) => void>();
  const context = createEditorContext(null, EditorState.create({ schema: documentSchema }), {
    editable: true,
    labels: DEFAULT_EDITOR_LABELS,
  });
  const menus = menubarMenus(context, {
    view: null,
    groups: [],
    openFind: null,
    zoom: { value, onChange, levels },
  });
  const entries = menus.find((menu) => menu.id === 'view')?.entries(context) ?? [];
  const entry = (id: string) => {
    const found = entries.find((candidate) => candidate.id === id);
    if (!found || !('onAction' in found)) throw new Error(`No ${id} entry.`);
    return found;
  };
  return { onChange, zoomIn: entry('zoom-in'), zoomOut: entry('zoom-out') };
}

describe('menubarMenus', () => {
  it('DOCE-EDITOR-6.4 zooms in and out to the next of the zoom levels', () => {
    const { onChange, zoomIn, zoomOut } = zoomEntries(100, [50, 100, 150]);
    zoomIn.onAction?.();
    zoomOut.onAction?.();
    expect(onChange.mock.calls).toEqual([[150], [50]]);
  });

  it('DOCE-EDITOR-4.10 leaves the layouts out of View, which the status bar switches', () => {
    const context = createEditorContext(null, EditorState.create({ schema: documentSchema }), {
      editable: true,
      labels: DEFAULT_EDITOR_LABELS,
    });
    const menus = menubarMenus(context, { view: null, groups: [], openFind: null, zoom: null });
    const ids = menus.flatMap((menu) => menu.entries(context).map((entry) => entry.id));
    expect(ids).not.toContain('layout-page');
    expect(ids).not.toContain('layout-web');
  });

  it('DOCE-EDITOR-6.4 disables zooming past the first and last level', () => {
    const { zoomIn, zoomOut } = zoomEntries(150, [50, 100, 150]);
    expect(zoomIn.isDisabled).toBe(true);
    expect(zoomOut.isDisabled).toBe(false);
  });

  it('DOCE-EDITOR-4.10 says why the text styles and the table cannot be used, locked or read', () => {
    const locked = EditorState.create({
      schema: documentSchema,
      plugins: [createEditLock({ isLocked: () => true })],
    });
    const plain = EditorState.create({ schema: documentSchema });
    const entriesOf = (state: EditorState, editable: boolean) => {
      const context = createEditorContext(null, state, {
        editable,
        labels: DEFAULT_EDITOR_LABELS,
      });
      const menus = menubarMenus(context, {
        view: null,
        groups: [],
        openFind: null,
        zoom: null,
      });
      const entry = (menu: string, id: string) =>
        menus
          .find((each) => each.id === menu)
          ?.entries(context)
          .find((each) => each.id === id);
      return [entry('format', 'text-style'), entry('insert', 'insert-table')];
    };
    for (const [state, editable, reason] of [
      [locked, true, DEFAULT_EDITOR_LABELS.reasonLocked],
      [plain, false, DEFAULT_EDITOR_LABELS.reasonReading],
    ] as const) {
      for (const entry of entriesOf(state, editable)) {
        expect(entry).toMatchObject({
          isDisabled: true,
          focusableWhenDisabled: true,
          description: reason,
        });
      }
    }
  });
});
