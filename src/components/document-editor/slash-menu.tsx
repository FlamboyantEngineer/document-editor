// The slash menu: `/` typed at the start of a block or after a space opens a list of what the
// writer can insert there, narrowed as they type on (`/head`), and the option chosen takes the
// typed text's place. The optional button on an empty line that types the `/` is a decoration
// of the document (`writing-decorations.ts`).

import type { CompletionListItem } from '@flamboyantengineer/ui-components/completion-list';
import {
  FontSizeGlyph,
  Heading1Glyph,
  Heading2Glyph,
  Heading3Glyph,
  type Key,
  ParagraphGlyph,
  TableGlyph,
} from '@flamboyantengineer/ui-components/core';
import type { IconSource } from '@flamboyantengineer/ui-components/icon';
import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';
import type { EditorView } from 'prosemirror-view';
import { useMemo } from 'react';
import {
  insertTable,
  replaceTrigger,
  shortcutsOf,
  triggerAt,
  type TriggerMatch,
} from '../../engine/index.js';
import { createHooks } from '../../utils/hooks.js';
import { blockStyles } from './block-styles.js';
import { contextOnState, type EditorContext } from './editor-context.js';
import type { InsertFeatures } from './insert-controls.js';
import { symbolEntry } from './symbol-dialog.js';
import { builtInToolbarGroups } from './toolbar-groups.js';
import {
  ALL_OPTIONAL,
  isItemEnabled,
  type ToolbarGroup,
  type ToolbarItem,
} from './toolbar-items.js';
import { type MenuKeys, TriggerMenu, useTriggerMatch } from './trigger-menu.js';

const hooks = createHooks('document-editor', ['slash-menu']);

/** An option of the slash menu. */
export interface SlashMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: IconSource;
  /**
   * The heading of the group it shows under. The menu keeps a group's options together, the
   * group with the best match first; options without one show without a heading.
   */
  readonly group?: string | undefined;
  /** More words the writer finds it by, beside its label. */
  readonly keywords?: readonly string[] | undefined;
  /** Inserts it, once the typed text is gone. */
  readonly run: (context: EditorContext) => void;
  /** Whether it can be inserted at the caret; options that cannot are left out. Defaults to true. */
  readonly isEnabled?: ((context: EditorContext) => boolean) | undefined;
}

/** How the host shapes the slash menu. */
export interface SlashMenuOptions {
  /** Options added after the editor's. */
  readonly items?: readonly SlashMenuItem[] | undefined;
  /** Reorders, drops or adds options once the host's joined the editor's. */
  readonly arrange?: ((items: readonly SlashMenuItem[]) => readonly SlashMenuItem[]) | undefined;
  /** Shows a button on the empty line the caret is on that opens the menu. Defaults to false. */
  readonly emptyLineButton?: boolean | undefined;
}

// The text styles with a glyph of their own; the others draw the text style glyph.
const STYLE_ICONS = new Map<string, IconSource>([
  ['paragraph', ParagraphGlyph],
  ['heading-1', Heading1Glyph],
  ['heading-2', Heading2Glyph],
  ['heading-3', Heading3Glyph],
]);

const TABLE: Parameters<typeof insertTable>[0] = { rows: 3, columns: 3 };

// A menu entry the writer can choose now, as an option.
function entryItems(entries: readonly MenuEntry[], icon: IconSource | undefined): SlashMenuItem[] {
  return entries.flatMap((entry): SlashMenuItem[] => {
    if (entry.type === 'section') return entryItems(entry.items, icon);
    if (entry.type === 'separator' || entry.isDisabled || !entry.onAction || entry.items) return [];
    const { onAction } = entry;
    return [{ id: String(entry.id), label: entry.label, icon, run: () => onAction() }];
  });
}

// A toolbar item as options: a button as one, a menu as its entries, the symbol picker as the entry
// that opens its dialog.
function toolbarItemOptions(item: ToolbarItem, context: EditorContext): SlashMenuItem[] {
  if (!(item.isVisible?.(context) ?? true)) return [];
  if (item.kind === 'custom') {
    if (item.id !== 'symbol') return [];
    const entry = symbolEntry(context);
    return entryItems([entry], entry.icon);
  }
  if (item.kind === 'button') {
    return [
      {
        id: item.id,
        label: item.label,
        icon: item.icon,
        run: item.run,
        isEnabled: (current) => isItemEnabled(item, current),
      },
    ];
  }
  return isItemEnabled(item, context) ? entryItems(item.entries(context), item.icon) : [];
}

/**
 * The editor's options at the caret, in groups: the text styles, the lists, a table and the insert
 * toolbar group's items and menu entries, then the references, each with what it does.
 */
function builtInSlashItems(
  context: EditorContext,
  groups: readonly ToolbarGroup[],
  customStyles: readonly string[],
): SlashMenuItem[] {
  const { schema } = context.state;
  const { labels } = context;
  const names = labels.slashGroups;
  const styles = blockStyles(schema, labels, {
    shortcuts: shortcutsOf(context.state),
    customStyles,
  }).map(({ id, label, command }): SlashMenuItem => ({
    id,
    label,
    icon: STYLE_ICONS.get(id) ?? FontSizeGlyph,
    group: names.text,
    run: (current) => current.run(command),
    isEnabled: (current) => current.canRun(command),
  }));
  const table: SlashMenuItem = {
    id: 'insert-table',
    label: labels.table,
    icon: TableGlyph,
    run: (current) => current.run(insertTable(TABLE)),
    isEnabled: (current) => current.canRun(insertTable(TABLE)),
  };
  const optionsOf = (id: string) =>
    (groups.find((group) => group.id === id)?.items ?? []).flatMap((item) =>
      toolbarItemOptions(item, context),
    );
  const inGroup = (group: string, items: readonly SlashMenuItem[]) =>
    items.map((item) => ({ ...item, group }));
  return [
    ...styles,
    ...inGroup(names.lists, optionsOf('lists')),
    ...inGroup(names.objects, [table, ...optionsOf('insert')]),
    ...inGroup(names.references, optionsOf('references')),
  ];
}

// How well a word matches the query, ignoring case: 0 when it starts with it, 1 when a word in it
// does, 2 when it holds it elsewhere; null for no match.
function scoreOf(word: string, query: string): number | null {
  const [text, typed] = [word.toLocaleLowerCase(), query.toLocaleLowerCase()];
  if (text.startsWith(typed)) return 0;
  const at = text.indexOf(typed);
  if (at < 0) return null;
  return /[\s\-_]/.test(text.charAt(at - 1)) ? 1 : 2;
}

// The options with each group's together, in the order its first option comes.
function groupsTogether(items: readonly SlashMenuItem[]): SlashMenuItem[] {
  const order = [...new Set(items.map((item) => item.group))];
  return order.flatMap((group) => items.filter((item) => item.group === group));
}

// The options matching the query, best first and each group's together, as the list shows them.
function matching(items: readonly SlashMenuItem[], query: string, context: EditorContext) {
  const found = items
    .filter((item) => item.isEnabled?.(context) ?? true)
    .map((item) => {
      const scores = [item.label, ...(item.keywords ?? [])]
        .map((word) => (query ? scoreOf(word, query) : 0))
        .filter((score): score is number => score !== null);
      return { item, score: scores.length > 0 ? Math.min(...scores) : null };
    })
    .filter((each): each is { item: SlashMenuItem; score: number } => each.score !== null)
    .sort((a, b) => a.score - b.score)
    .map(({ item }) => item);
  return groupsTogether(found);
}

const SLASH = { char: '/' } as const;

/** Whether the writer has typed a slash the menu may open at. */
export const isSlashTyped = (context: EditorContext): boolean =>
  context.editable && !context.locked && triggerAt(context.state, SLASH) !== null;

/** What the slash menu reads. */
interface DocumentSlashMenuProps {
  context: EditorContext;
  view: EditorView | null;
  menuKeys: MenuKeys;
  options: SlashMenuOptions;
  features: InsertFeatures;
  templateStyle: Readonly<Record<string, string>>;
}

// The options the menu offers at a trigger, with the host's.
function useSlashItems(
  { context, options, features, templateStyle }: DocumentSlashMenuProps,
  match: TriggerMatch | null,
) {
  const { schema } = context.state;
  const { labels } = context;
  const shortcuts = shortcutsOf(context.state);
  const groups = useMemo(
    () =>
      builtInToolbarGroups(schema, labels, {
        templateStyle,
        features,
        shortcuts,
        optional: ALL_OPTIONAL,
      }),
    [schema, labels, templateStyle, features, shortcuts],
  );
  if (!match) return { items: [], withIcons: false };
  const joined = [
    ...builtInSlashItems(context, groups, features.customStyles ?? []),
    ...(options.items ?? []),
  ];
  const all = options.arrange ? options.arrange(joined) : joined;
  return {
    items: matching(all, match.query, context),
    withIcons: all.every((item) => item.icon !== undefined),
  };
}

/**
 * The slash menu (DOCE-EDITOR-4.22): a `/` typed while the writer can edit opens the editor's
 * options and the host's, narrowed by the text typed after it; the option chosen replaces it. The
 * options show their icons only while every option offered has one.
 */
export function DocumentSlashMenu(props: DocumentSlashMenuProps) {
  const { context, view, menuKeys } = props;
  const isEnabled = context.editable && !context.locked && view !== null;
  const { match, dismiss } = useTriggerMatch(context.state, SLASH, isEnabled);
  const { items, withIcons } = useSlashItems(props, match);
  // The options draw their icons only while every option has one, so the labels line up.
  const listItems = useMemo(
    () =>
      items.map((item): CompletionListItem => {
        const completionListItem: CompletionListItem = {
          id: item.id,
          label: item.label,
          group: item.group,
        };
        if (withIcons) completionListItem.icon = item.icon;
        return completionListItem;
      }),
    [items, withIcons],
  );
  const choose = (key: Key, at: TriggerMatch) => {
    const item = items.find((each) => each.id === key);
    if (!item) return;
    context.run(replaceTrigger(at));
    // The option runs on the document without the typed text, not on the state the menu showed.
    item.run(view ? contextOnState(context, view.state) : context);
  };
  if (!view || !match) return null;
  return (
    <TriggerMenu
      {...hooks.slot('slash-menu')}
      view={view}
      match={match}
      dismiss={dismiss}
      items={listItems}
      menuKeys={menuKeys}
      label={context.labels.slashMenu}
      emptyState={context.labels.noMatches}
      onChoose={choose}
    />
  );
}
