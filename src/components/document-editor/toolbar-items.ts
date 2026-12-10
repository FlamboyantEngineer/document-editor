// The toolbar as data: groups of items, each a button, a menu or a control the host draws. The
// editor's own controls are items too, with stable ids, so a host can add its items among them,
// move them or leave them out.

import type { IconSource } from '@flamboyantengineer/ui-components/icon';
import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';
import type { Schema } from 'prosemirror-model';
import type { ReactNode } from 'react';
import { getShortcuts, type ShortcutTable } from '../../engine/index.js';
import { keysOf } from '../keys-of.js';
import { type EditorContext, unavailableReason } from './editor-context.js';
import { inFootnote } from './footnote-keys.js';

interface ToolbarItemBase {
  /** Unique in the toolbar. */
  readonly id: string;
  /** The group the item joins: one of the editor's (`TOOLBAR_GROUPS`) or a group of the host's. */
  readonly group?: string | undefined;
  /** Whether the item shows; defaults to always. */
  readonly isVisible?: ((context: EditorContext) => boolean) | undefined;
  /**
   * False for an item whose change no suggestion records, as a page break or a list of contents:
   * disabled, with the reason, while the writer suggests, as a suggestion would refuse it
   * (DOCE-SUGGESTIONS-1.5). Defaults to true.
   */
  readonly suggestable?: boolean | undefined;
}

/** A button that runs an action, drawn as its icon when it has one and its label otherwise. */
export interface ToolbarButtonItem extends ToolbarItemBase {
  readonly kind: 'button';
  readonly label: string;
  readonly icon?: IconSource;
  /** Shown in the button's tooltip, such as `Ctrl+B`. */
  readonly shortcut?: string | undefined;
  readonly run: (context: EditorContext) => void;
  /** Whether the button can be pressed; defaults to while the writer can edit there. */
  readonly isEnabled?: ((context: EditorContext) => boolean) | undefined;
  /**
   * Why the button cannot be pressed now, shown while it is disabled, which keeps it focusable;
   * defaults to why the writer cannot edit there.
   */
  readonly disabledReason?: ((context: EditorContext) => string | undefined) | undefined;
  /** Makes the button a toggle, pressed while this holds, such as a format of the selection. */
  readonly isPressed?: ((context: EditorContext) => boolean) | undefined;
}

/** A button that opens a menu of entries, each with its own action. */
export interface ToolbarMenuItem extends ToolbarItemBase {
  readonly kind: 'menu';
  readonly label: string;
  readonly icon?: IconSource;
  readonly entries: (context: EditorContext) => readonly MenuEntry[];
  /** Whether the menu can open; defaults to while the writer can edit there. */
  readonly isEnabled?: ((context: EditorContext) => boolean) | undefined;
  /** Why the menu cannot open now; defaults to why the writer cannot edit there. */
  readonly disabledReason?: ((context: EditorContext) => string | undefined) | undefined;
}

/**
 * A control the host draws itself, such as a picker in a popover: `render` draws it from the
 * editor context, again for every state the editor shows, in the render after the document's;
 * `control` is an element that reads what it shows itself (`useDocumentEditorState`), so it draws
 * only when that changes (DOCE-EDITOR-1.7).
 */
export type ToolbarCustomItem = ToolbarItemBase & { readonly kind: 'custom' } & (
    | { readonly render: (context: EditorContext) => ReactNode; readonly control?: undefined }
    | { readonly control: ReactNode; readonly render?: undefined }
  );

export type ToolbarItem = ToolbarButtonItem | ToolbarMenuItem | ToolbarCustomItem;

/** A run of items between separators. */
export interface ToolbarGroup {
  readonly id: string;
  /** Names the group for assistive technology. */
  readonly label?: string | undefined;
  /** Joins the group's controls into one segmented run. */
  readonly attached?: boolean | undefined;
  /** Sets the group off from the one before it by a separator. Defaults to true. */
  readonly divided?: boolean | undefined;
  readonly items: readonly ToolbarItem[];
}

/** The editor's own groups, in order, and the ids of their items. */
export const TOOLBAR_GROUPS = {
  view: ['document-menu', 'save'],
  history: ['undo', 'redo'],
  'block-style': ['block-style'],
  marks: ['bold', 'italic', 'underline', 'strikethrough', 'superscript', 'subscript'],
  lists: ['bullet-list', 'numbered-list'],
  references: ['reference'],
  insert: [
    'footnote',
    'page-break',
    'figure',
    'insert-table',
    'code-block',
    'math',
    'script',
    'contents',
    'symbol',
    'abbreviation',
    'section',
    'variable',
    'image-asset',
  ],
  layout: ['layout'],
  mode: ['presence', 'mode', 'markup'],
} as const;

/** The editor's own items it leaves out unless the host names them (`optional`), with their group. */
const OPTIONAL_TOOLBAR_ITEMS = { link: 'marks', checklist: 'lists' } as const;

/** One of the editor's own items it leaves out by default. */
export type OptionalToolbarItem = keyof typeof OPTIONAL_TOOLBAR_ITEMS;

/** Every optional item, as the menubar and the slash menu offer them. */
export const ALL_OPTIONAL = keysOf(OPTIONAL_TOOLBAR_ITEMS);

/** What happens to a toolbar too wide for its row: it wraps onto more rows, or scrolls. */
export type ToolbarOverflow = 'wrap' | 'scroll';

/** How the host shapes the editor's toolbar. */
export interface DocumentToolbarOptions {
  /**
   * Items added to the editor's: each joins the group it names, after that group's items, and an
   * item naming no group, or a group the toolbar lacks, joins a group of that name at the end.
   */
  readonly items?: readonly ToolbarItem[] | undefined;
  /**
   * The editor's own items it leaves out by default to show, each at the end of its group
   * (`OPTIONAL_TOOLBAR_ITEMS`): `link` among the marks, `checklist` among the lists.
   */
  readonly optional?: readonly OptionalToolbarItem[] | undefined;
  /** Rearranges the groups once the items joined them: reorders, drops or regroups items. */
  readonly arrange?: ((groups: readonly ToolbarGroup[]) => readonly ToolbarGroup[]) | undefined;
  /** The host's own controls before the editor's, such as the document's name. */
  readonly start?: ReactNode;
  /** The host's own controls after the editor's, such as saving and the workflow state. */
  readonly end?: ReactNode;
  /** What happens when the toolbar does not fit its row. Defaults to `wrap`. */
  readonly overflow?: ToolbarOverflow | undefined;
}

// Whether an item is held back while the writer suggests, as no suggestion records its change.
const heldWhileSuggesting = (item: ToolbarItemBase, context: EditorContext) =>
  context.isSuggesting && item.suggestable === false;

/**
 * Whether an item can be used, by its `isEnabled` or, by default, while the writer can edit; never
 * while the writer suggests for an item no suggestion records (`suggestable`).
 */
export const isItemEnabled = (item: ToolbarButtonItem | ToolbarMenuItem, context: EditorContext) =>
  !heldWhileSuggesting(item, context) &&
  (item.isEnabled ? item.isEnabled(context) : context.isEditable && !context.locked);

/** Whether an item can be used and, while it cannot, why. */
export interface ItemAvailability {
  readonly enabled: boolean;
  readonly reason: string | undefined;
}

/** Whether an item can be used and, while it cannot, why: its `isEnabled` asked once. */
export function itemAvailability(
  item: ToolbarButtonItem | ToolbarMenuItem,
  context: EditorContext,
): ItemAvailability {
  if (isItemEnabled(item, context)) return { enabled: true, reason: undefined };
  const editable = context.isEditable && !context.locked;
  if (editable && heldWhileSuggesting(item, context))
    return { enabled: false, reason: context.labels.reasonSuggesting };
  const reason = item.disabledReason
    ? item.disabledReason(context)
    : (unavailableReason(context) ??
      (inFootnote(context.state) ? context.labels.reasonFootnote : undefined));
  return { enabled: false, reason };
}

/** Why a disabled item cannot be used, by its `disabledReason` or why the writer cannot edit. */
export const disabledReasonOf = (
  item: ToolbarButtonItem | ToolbarMenuItem,
  context: EditorContext,
): string | undefined => itemAvailability(item, context).reason;

/** The groups with the host's items joined to them, then arranged as the host asks. */
export function arrangeToolbar(
  builtIn: readonly ToolbarGroup[],
  { items = [], arrange }: DocumentToolbarOptions,
): readonly ToolbarGroup[] {
  const groups = builtIn.map((group) => ({ ...group, items: [...group.items] }));
  for (const item of items) {
    const id = item.group ?? 'host';
    let group = groups.find((each) => each.id === id);
    if (!group) {
      group = { id, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  return arrange ? arrange(groups) : groups;
}

/** What the toolbars build their items from: the same for every state while the editor's setup is. */
export interface ToolbarBasics {
  readonly schema: Schema;
  readonly labels: EditorContext['labels'];
  readonly shortcuts: ShortcutTable;
}

/** The toolbars' basics as the editor's context gives them (`useEditorPart` with `sameBasics`). */
export const toolbarBasics = (context: EditorContext): ToolbarBasics => ({
  schema: context.state.schema,
  labels: context.labels,
  shortcuts: getShortcuts(context.state),
});

export const sameBasics = (a: ToolbarBasics, b: ToolbarBasics) =>
  a.schema === b.schema && a.labels === b.labels && a.shortcuts === b.shortcuts;

/** Which of the groups' items show, one character for each, for a state. */
export const visibleItemsOf = (groups: readonly ToolbarGroup[], context: EditorContext) =>
  groups
    .flatMap((group) => group.items.map((item) => ((item.isVisible?.(context) ?? true) ? 1 : 0)))
    .join('');
