import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema, parseMarkup } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { appendElement } from '../../../test/elements.js';
import { createEditLock } from '../../engine/index.js';
import type { EditorZoom } from './document-status-bar.js';
import { createEditorContext } from './editor-context.js';
import { DEFAULT_EDITOR_LABELS } from './editor-labels.js';
import { createMenubarMenus } from './menubar-menus.js';
import { builtInToolbarGroups } from './toolbar-groups.js';
import { ALL_OPTIONAL, arrangeToolbar } from './toolbar-items.js';

installEditorDom();

// The Edit menu's items, apart from its separators, for a view the writer can edit or reads.
function editItems(editable: boolean) {
  const state = EditorState.create({ schema: documentSchema });
  const view = new EditorView(appendElement(document.body, 'div'), { state });
  const context = createEditorContext(view, state, {
    isEditable: editable,
    labels: DEFAULT_EDITOR_LABELS,
  });
  const menus = createMenubarMenus(context, {
    view,
    groups: [],
    openFind: () => undefined,
    openReplace: () => undefined,
    zoom: null,
  });
  const entries = menus.find((menu) => menu.id === 'edit')?.entries(context) ?? [];
  view.destroy();
  return entries.filter((entry) => entry.type !== 'separator');
}

// Whether each item starts its label where the others do: with an icon, or inset as if it had one.
const linedUp = (entries: readonly MenuEntry[]) =>
  entries.every((entry) => entry.type === 'separator' || 'icon' in entry || entry.inset === true);

function zoomEntries(value: number, levels: readonly number[], fit?: EditorZoom['fit']) {
  const onChange = vi.fn<(zoom: number) => void>();
  const context = createEditorContext(null, EditorState.create({ schema: documentSchema }), {
    isEditable: true,
    labels: DEFAULT_EDITOR_LABELS,
  });
  const menus = createMenubarMenus(context, {
    view: null,
    groups: [],
    openFind: null,
    zoom: { value, onChange, levels, fit },
  });
  const entries = menus.find((menu) => menu.id === 'view')?.entries(context) ?? [];
  const entry = (id: string) => {
    const found = entries.find((candidate) => candidate.id === id);
    if (!found || !('onAction' in found)) throw new Error(`No ${id} entry.`);
    return found;
  };
  return {
    onChange,
    zoomIn: entry('zoom-in'),
    zoomOut: entry('zoom-out'),
    fitWidth: entries.find((candidate) => candidate.id === 'zoom-fit-width'),
  };
}

const icon = () => null;

const entriesOf = (state: EditorState, editable: boolean) => {
  const context = createEditorContext(null, state, {
    isEditable: editable,
    labels: DEFAULT_EDITOR_LABELS,
  });
  const menus = createMenubarMenus(context, {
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

describe('createMenubarMenus', () => {
  it('DOCE-EDITOR-6.4 zooms in and out to the next of the zoom levels', () => {
    const { onChange, zoomIn, zoomOut } = zoomEntries(100, [50, 100, 150]);
    zoomIn.onAction?.();
    zoomOut.onAction?.();
    expect(onChange.mock.calls).toEqual([[150], [50]]);
  });

  it('DOCE-EDITOR-4.10 leaves the layouts out of View, which the status bar switches', () => {
    const context = createEditorContext(null, EditorState.create({ schema: documentSchema }), {
      isEditable: true,
      labels: DEFAULT_EDITOR_LABELS,
    });
    const menus = createMenubarMenus(context, {
      view: null,
      groups: [],
      openFind: null,
      zoom: null,
    });
    const ids = menus.flatMap((menu) => menu.entries(context).map((entry) => entry.id));
    expect(ids).not.toContain('layout-page');
    expect(ids).not.toContain('layout-web');
  });

  it('DOCE-EDITOR-6.39 offers Fit width while the reader can fit the zoom', () => {
    const onFit = vi.fn();
    const { fitWidth } = zoomEntries(37, [50, 100], onFit);
    expect(fitWidth).toMatchObject({ label: 'Fit width' });
    if (fitWidth && 'onAction' in fitWidth) fitWidth.onAction?.();
    expect(onFit).toHaveBeenCalledTimes(1);
    expect(zoomEntries(100, [50, 100]).fitWidth).toBeUndefined();
  });

  it('DOCE-EDITOR-6.4 disables zooming past the first and last level', () => {
    const { zoomIn, zoomOut } = zoomEntries(150, [50, 100, 150]);
    expect(zoomIn.isDisabled).toBe(true);
    expect(zoomOut.isDisabled).toBe(false);
  });

  it('DOCE-EDITOR-4.10 DOCE-EDITOR-4.32 says why the text styles and the table cannot be used where locked, and leaves Insert and Format out while reading', () => {
    const locked = EditorState.create({
      schema: documentSchema,
      plugins: [createEditLock({ isLocked: () => true })],
    });
    const plain = EditorState.create({ schema: documentSchema });
    for (const entry of entriesOf(locked, true)) {
      expect(entry).toMatchObject({
        isDisabled: true,
        focusableWhenDisabled: true,
        description: DEFAULT_EDITOR_LABELS.reasonLocked,
      });
    }
    const reading = createEditorContext(null, plain, {
      isEditable: false,
      labels: DEFAULT_EDITOR_LABELS,
    });
    const menus = createMenubarMenus(reading, {
      view: null,
      groups: [],
      openFind: null,
      zoom: null,
    });
    expect(menus.map((menu) => menu.id)).not.toContain('insert');
    expect(menus.map((menu) => menu.id)).not.toContain('format');
    // A host's entries keep their menu while reading.
    const hosted = createMenubarMenus(
      reading,
      { view: null, groups: [], openFind: null, zoom: null },
      { items: [{ menu: 'insert', entries: () => [{ id: 'host-note', label: 'Note' }] }] },
    );
    expect(hosted.find((menu) => menu.id === 'insert')?.entries(reading)).toMatchObject([
      { id: 'host-note' },
    ]);
  });

  it('DOCE-EDITOR-4.10 offers the clipboard, finding and replacing in Edit, labels lined up', () => {
    const items = editItems(true);
    expect(items.map((entry) => entry.id)).toEqual([
      'cut',
      'copy',
      'paste',
      'paste-text',
      'select-all',
      'find',
      'replace',
    ]);
    expect(linedUp(items)).toBe(true);
    expect(items.find((entry) => entry.id === 'paste-text')).toMatchObject({ inset: true });
  });

  it('DOCE-EDITOR-4.10 leaves Replace out while the document is read', () => {
    const items = editItems(false);
    expect(items.map((entry) => entry.id)).not.toContain('replace');
    expect(items.find((entry) => entry.id === 'cut')).toMatchObject({ isDisabled: true });
  });

  it("DOCE-EDITOR-4.10 lines up a host's menu and leaves a menu without icons as it is", () => {
    const state = EditorState.create({ schema: documentSchema });
    const context = createEditorContext(null, state, {
      isEditable: true,
      labels: DEFAULT_EDITOR_LABELS,
    });
    const menus = createMenubarMenus(
      context,
      { view: null, groups: [], openFind: null, zoom: null },
      {
        items: [
          {
            menu: 'host',
            label: 'Host',
            entries: () => [
              { id: 'one', label: 'One', icon },
              { id: 'two', label: 'Two', items: [{ id: 'three', label: 'Three' }] },
            ],
          },
        ],
      },
    );
    const host = menus.find((menu) => menu.id === 'host')?.entries(context) ?? [];
    expect(host[1]).toMatchObject({ inset: true, items: [{ id: 'three' }] });
    const submenu = host[1]?.type === undefined ? (host[1]?.items ?? []) : [];
    expect(submenu[0]).not.toHaveProperty('inset');
  });

  it("DOCE-EDITOR-4.10 inserts a table, a link, a symbol and the host's items; formats code", () => {
    const state = EditorState.create({ schema: documentSchema });
    const openDialog = vi.fn();
    const context = createEditorContext(null, state, {
      isEditable: true,
      labels: DEFAULT_EDITOR_LABELS,
      openDialog,
    });
    const builtIn = builtInToolbarGroups(documentSchema, DEFAULT_EDITOR_LABELS, {
      templateStyle: {},
      optional: ALL_OPTIONAL,
    });
    const groups = arrangeToolbar(builtIn, {
      items: [{ kind: 'button', id: 'insert-date', group: 'insert', label: 'Date', run: vi.fn() }],
    });
    const menus = createMenubarMenus(context, { view: null, groups, openFind: null, zoom: null });
    const ids = (menu: string) =>
      (menus.find((each) => each.id === menu)?.entries(context) ?? []).map((entry) => entry.id);
    const insert = menus.find((menu) => menu.id === 'insert')?.entries(context) ?? [];
    expect(ids('insert').slice(0, 2)).toEqual(['insert-table', 'link']);
    expect(ids('insert')).toEqual(expect.arrayContaining(['symbol', 'insert-date']));
    expect(insert[0]).toMatchObject({ label: 'Table', shortcut: expect.any(String) });
    const symbol = insert.find((entry) => entry.id === 'symbol');
    if (!symbol || !('onAction' in symbol)) throw new Error('No symbol entry.');
    symbol.onAction?.();
    expect(openDialog).toHaveBeenCalledWith({ kind: 'symbol' });
    expect(ids('format')).toEqual(expect.arrayContaining(['inline-code', 'clear-formatting']));
    expect(ids('format')).not.toContain('link');
  });
});

// Format's text styles, by id, with whether each is disabled, at the start of `html`'s first text.
function stylesAt(html: string) {
  const doc = parseMarkup(html);
  const state = EditorState.create({ doc, selection: TextSelection.atStart(doc) });
  const view = new EditorView(appendElement(document.body, 'div'), { state });
  const context = createEditorContext(view, state, {
    isEditable: true,
    labels: DEFAULT_EDITOR_LABELS,
  });
  const menus = createMenubarMenus(context, { view, groups: [], openFind: null, zoom: null });
  const styles = menus
    .find((menu) => menu.id === 'format')
    ?.entries(context)
    .find((entry) => entry.id === 'text-style');
  view.destroy();
  const items = styles?.type === undefined ? (styles?.items ?? []) : [];
  return Object.fromEntries(
    items.map((item) => [item.id, item.type === undefined && item.isDisabled === true]),
  );
}

describe('text styles in Format', () => {
  it('DOCE-EDITOR-4.10 offers only the styles that change the block, as a heading in a list item', () => {
    expect(stylesAt('<h1>Title</h1>')).toMatchObject({
      paragraph: false,
      'heading-1': true,
      'heading-2': false,
    });
    expect(stylesAt('<ul><li><p>Item</p></li></ul>')).toMatchObject({
      paragraph: true,
      'heading-1': true,
      'heading-6': true,
    });
  });
});
