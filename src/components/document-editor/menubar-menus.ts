// The menubar's menus as data: File, with the host's exports, Edit, View, Insert, Format and
// Tools. They are built from the toolbar's own items and the host's, so the menus and the toolbar
// run the same commands, beside entries the toolbar has no room for: the clipboard, selecting
// everything, finding and replacing, the layouts, the zoom and the tools. The host adds entries to
// any menu, or a menu of its own, and arranges them.

import { FitWidthGlyph, TableGlyph } from '@flamboyantengineer/ui-components/core';
import type { MenuEntry, MenuItemEntry } from '@flamboyantengineer/ui-components/menu';
import { findNextZoomLevel } from '@flamboyantengineer/ui-components/zoom-control';
import type { Command } from 'prosemirror-state';
import {
  formatShortcutLabel,
  getShortcuts,
  insertTable,
  setTextblockType,
} from '../../engine/index.js';
import { selectDocumentContent } from '../../engine/shortcut-commands.js';
import { keysOf } from '../keys-of.js';
import { HEADING_LEVELS, headingShortcut } from './block-styles.js';
import { clipboardEntries } from './clipboard-entries.js';
import { exportEntries } from './document-menu.js';
import type { EditorZoom } from './document-status-bar.js';
import type { EditorContext } from './editor-context.js';
import type { FigurePasteOptions } from './figure-paste.js';
import {
  type EntryAvailability,
  markEntries,
  MOVED_TO_INSERT,
  unavailable,
} from './menu-entries.js';
import { alignMenuIcons } from './menu-icons.js';
import { markupEntries, modeEntries, type ShellFeatures } from './mode-controls.js';
import { symbolEntry } from './symbol-dialog.js';
import { itemAvailability, type ToolbarGroup, type ToolbarItem } from './toolbar-items.js';
import { toolsEntries, type ToolsFeatures } from './tools-entries.js';
import type { DocumentExports } from './use-document-exports.js';

/**
 * A top-level menu of the menubar: its label, and its entries as a state shows them, built only
 * while the menu is open (DOCE-EDITOR-4.10).
 */
export interface DocumentMenu {
  readonly id: string;
  readonly label: string;
  readonly entries: (context: EditorContext) => readonly MenuEntry[];
}

/** How the host shapes the menubar. */
export interface DocumentMenubarOptions {
  /** Entries the host adds at the end of a menu, by the menu's id; an unknown id adds a menu. */
  readonly items?:
    | readonly {
        readonly menu: string;
        readonly label?: string;
        readonly entries: (context: EditorContext) => readonly MenuEntry[];
      }[]
    | undefined;
  /** Receives the menus and returns them reordered, without some or with entries changed. */
  readonly arrange?: ((menus: readonly DocumentMenu[]) => readonly DocumentMenu[]) | undefined;
}

/** What the menus offer beside the toolbar's items. */
export interface MenubarFeatures extends ToolsFeatures {
  readonly groups: readonly ToolbarGroup[];
  readonly openFind: (() => void) | null;
  /** Opens the find bar at its replacement; null while the editor has no find bar. */
  readonly openReplace?: (() => void) | null | undefined;
  /** How Edit > Paste takes images, as a paste from the keyboard does. */
  readonly images?: FigurePasteOptions | null | undefined;
  readonly zoom?: EditorZoom | null;
  /** What the mode and markup controls change, while the host offers them. */
  readonly shell?: ShellFeatures | undefined;
  /** The host's exports, offered under File > Export. */
  readonly exports?: DocumentExports | undefined;
}

const separator = (id: string): MenuEntry => ({ type: 'separator', id });

// A toolbar item as a menu entry: a button runs, a menu becomes a submenu; a control the host
// draws has no entry.
function entryOf(item: ToolbarItem, context: EditorContext): MenuEntry[] {
  if (item.kind === 'custom') return [];
  const { enabled, reason } = itemAvailability(item, context);
  const disabled: EntryAvailability = {
    isDisabled: !enabled,
    focusableWhenDisabled: reason !== undefined,
  };
  if (reason !== undefined) disabled.description = reason;
  const entry: MenuItemEntry = { id: item.id, label: item.label, ...disabled };
  if (item.icon) entry.icon = item.icon;
  if (item.kind === 'menu') {
    entry.items = item.entries(context);
    return [entry];
  }
  if (item.shortcut) entry.shortcut = item.shortcut;
  entry.onAction = () => item.run(context);
  return [entry];
}

// The toolbar's items in a group, by its id.
const groupItems = (features: MenubarFeatures, id: string) =>
  features.groups.find((group) => group.id === id)?.items ?? [];

// The entries of the toolbar's items in a group, by its id, but those another menu shows.
const groupEntries = (features: MenubarFeatures, id: string, context: EditorContext) =>
  groupItems(features, id)
    .filter((item) => !MOVED_TO_INSERT.includes(item.id))
    .flatMap((item) => entryOf(item, context));

// File > Print, showing its key, and File > Export, the host's exports; each disabled while it runs.
function fileEntries(context: EditorContext, exports: DocumentExports | undefined): MenuEntry[] {
  const { labels } = context;
  const items = exportEntries(context, exports);
  const print = exports?.print;
  return [
    ...(print
      ? [
          {
            id: 'print',
            label: labels.print,
            isDisabled: print.isRunning,
            shortcut: formatShortcutLabel(getShortcuts(context.state), 'print'),
            onAction: () => print.run(labels),
          },
        ]
      : []),
    ...(items.length === 0 ? [] : [{ id: 'export', label: labels.exportMenu, items }]),
  ];
}

// Edit's entries: the history, the clipboard as the context menu offers it, then selecting all,
// finding and replacing.
function editEntries(context: EditorContext, features: MenubarFeatures): MenuEntry[] {
  const { labels, view } = context;
  const shortcuts = getShortcuts(context.state);
  const editable = context.isEditable && !context.locked;
  const finding = (id: 'find' | 'replace', label: string, open: (() => void) | null | undefined) =>
    open ? [{ id, label, shortcut: formatShortcutLabel(shortcuts, id), onAction: open }] : [];
  return [
    ...groupEntries(features, 'history', context),
    ...(view
      ? [
          separator('edit-clipboard'),
          ...clipboardEntries(view, { labels, isEditable: editable, images: features.images }),
        ]
      : []),
    separator('edit-select'),
    {
      id: 'select-all',
      label: labels.selectAll,
      shortcut: formatShortcutLabel(shortcuts, 'select-all'),
      onAction: () => context.run(selectDocumentContent),
    },
    ...finding('find', labels.find, features.openFind),
    ...finding('replace', labels.replaceInDocument, editable ? features.openReplace : null),
  ];
}

// Zooming in and out steps to the next of the zoom levels, as the status bar's control does; each
// entry shows its key while the table binds one.
function zoomEntries(zoom: EditorZoom, context: EditorContext): MenuEntry[] {
  const { labels } = context;
  const shortcuts = getShortcuts(context.state);
  const step = (direction: 1 | -1) => findNextZoomLevel(zoom.levels, zoom.value, direction);
  const entry = (id: 'zoom-in' | 'zoom-out', label: string, next: number | undefined) => ({
    id,
    label,
    shortcut: formatShortcutLabel(shortcuts, id),
    isDisabled: next === undefined,
    onAction: () => {
      if (next !== undefined) zoom.onChange(next);
    },
  });
  return [
    entry('zoom-in', labels.zoomIn, step(1)),
    entry('zoom-out', labels.zoomOut, step(-1)),
    {
      id: 'zoom-reset',
      label: labels.zoomReset,
      shortcut: formatShortcutLabel(shortcuts, 'zoom-reset'),
      onAction: () => zoom.onChange(100),
    },
    ...(zoom.fit
      ? [
          {
            id: 'zoom-fit-width',
            label: labels.zoomFitWidth,
            icon: FitWidthGlyph,
            onAction: zoom.fit,
          },
        ]
      : []),
  ];
}

function viewEntries(context: EditorContext, features: MenubarFeatures): MenuEntry[] {
  const { labels } = context;
  const { zoom } = features;
  const zooms: MenuEntry[] = zoom ? zoomEntries(zoom, context) : [];
  const shell = features.shell ?? {};
  const modes: MenuEntry[] = [
    ...(shell.onModeChange
      ? [{ id: 'mode', label: labels.editingModeControl, items: modeEntries(context, shell) }]
      : []),
    ...(shell.onMarkupChange
      ? [{ id: 'markup', label: labels.markup, items: markupEntries(context, shell) }]
      : []),
  ];
  const parts = [modes, zooms].filter((part) => part.length > 0);
  return parts.flatMap((part, index) =>
    index === 0 ? part : [separator(`view-${String(index)}`), ...part],
  );
}

// A text style's entry: it runs the style, and is disabled where the style changes no block, as
// on blocks already in it or in a list item that takes no heading (DOCE-EDITOR-4.10).
const styleCommand = (context: EditorContext, command: Command) => ({
  ...unavailable(context, !context.canRun(command)),
  onAction: () => context.run(command),
});

function formatEntries(context: EditorContext, features: MenubarFeatures): MenuEntry[] {
  const { labels } = context;
  const shortcuts = getShortcuts(context.state);
  const { paragraph, heading } = context.state.schema.nodes;
  const styles: MenuEntry[] = [
    ...(paragraph
      ? [
          {
            id: 'paragraph',
            label: labels.paragraph,
            shortcut: formatShortcutLabel(shortcuts, 'paragraph'),
            ...styleCommand(context, setTextblockType(paragraph)),
          },
        ]
      : []),
    ...(heading
      ? HEADING_LEVELS.map((level) => ({
          id: `heading-${String(level)}`,
          label: labels.heading(level),
          shortcut: formatShortcutLabel(shortcuts, headingShortcut(level)),
          ...styleCommand(context, setTextblockType(heading, { level })),
        }))
      : []),
  ];
  return [
    ...groupEntries(features, 'marks', context),
    ...markEntries(context),
    separator('format-style'),
    {
      id: 'text-style',
      label: labels.blockType,
      ...unavailable(context, !context.isEditable || context.locked),
      items: styles,
    },
    separator('format-lists'),
    ...groupEntries(features, 'lists', context),
    ...groupEntries(features, 'layout', context),
  ];
}

const TABLE = insertTable({ rows: 3, columns: 3 });

// An item of the toolbar's insert group as Insert's entries: the symbol picker, which the toolbar
// draws as a popover, opens in a dialog; the table, which Insert offers first, is left out.
const insertEntryOf = (item: ToolbarItem, context: EditorContext): MenuEntry[] => {
  if (item.id === 'insert-table') return [];
  if (item.id === 'symbol' && item.kind === 'custom') return [symbolEntry(context)];
  return entryOf(item, context);
};

// The Insert menu's entries: a table and a link, then the toolbar's references and insert items,
// the host's among them.
const insertEntries = (context: EditorContext, features: MenubarFeatures): MenuEntry[] => [
  {
    id: 'insert-table',
    label: context.labels.table,
    icon: TableGlyph,
    shortcut: formatShortcutLabel(getShortcuts(context.state), 'insert-table'),
    ...unavailable(context, !context.canRun(TABLE)),
    onAction: () => context.run(TABLE),
  },
  ...groupItems(features, 'marks')
    .filter((item) => MOVED_TO_INSERT.includes(item.id))
    .flatMap((item) => entryOf(item, context)),
  ...groupEntries(features, 'references', context),
  ...groupItems(features, 'insert').flatMap((item) => insertEntryOf(item, context)),
];

// A menu's entries while the writer can change the document; none while reading or commenting, so
// the menubar leaves the menu out unless the host adds entries to it (DOCE-EDITOR-4.32).
const editingOnly =
  (build: (context: EditorContext, features: MenubarFeatures) => MenuEntry[]) =>
  (context: EditorContext, features: MenubarFeatures): MenuEntry[] =>
    context.isEditable ? build(context, features) : [];

// The menus' entries, by the menu's id, as a state and the features build them.
const BUILT_IN_MENUS = {
  file: (context, features) => fileEntries(context, features.exports),
  edit: editEntries,
  view: viewEntries,
  insert: editingOnly(insertEntries),
  format: editingOnly(formatEntries),
  tools: toolsEntries,
} satisfies Record<
  string,
  (context: EditorContext, features: MenubarFeatures) => readonly MenuEntry[]
>;

/**
 * The menubar's menus, with the host's entries, arranged as the host asks. A menu builds its entries
 * when asked for them (`entries`), its labels lined up whether or not an item draws an icon; a menu
 * without entries at `context` is left out.
 */
export function createMenubarMenus(
  context: EditorContext,
  features: MenubarFeatures,
  options: DocumentMenubarOptions = {},
): readonly DocumentMenu[] {
  const { labels } = context;
  const label = {
    file: labels.menuFile,
    edit: labels.menuEdit,
    view: labels.menuView,
    insert: labels.menuInsert,
    format: labels.menuFormat,
    tools: labels.menuTools,
  };
  const menus: DocumentMenu[] = keysOf(BUILT_IN_MENUS).map((id) => ({
    id,
    label: label[id],
    entries: (shown) => BUILT_IN_MENUS[id](shown, features),
  }));
  for (const item of options.items ?? []) {
    const index = menus.findIndex((menu) => menu.id === item.menu);
    const menu = menus[index];
    if (menu) {
      const { entries } = menu;
      menus[index] = { ...menu, entries: (shown) => [...entries(shown), ...item.entries(shown)] };
    } else menus.push({ id: item.menu, label: item.label ?? item.menu, entries: item.entries });
  }
  const arranged = (options.arrange ? options.arrange(menus) : menus).map((menu) => {
    const { entries } = menu;
    return { ...menu, entries: (shown: EditorContext) => alignMenuIcons(entries(shown)) };
  });
  return arranged.filter((menu) => menu.entries(context).length > 0);
}
