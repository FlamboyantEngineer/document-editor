// The editor's toolbar: its own groups of items and the host's, arranged as the host asks, between
// the host's start and end controls. Buttons with an icon show only the icon, named by their label;
// a pointer press keeps focus in the document.

import { Button } from '@flamboyantengineer/ui-components/button';
import { DropdownMenu } from '@flamboyantengineer/ui-components/dropdown-menu';
import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';
import {
  ToolbarRow,
  ToolbarRowGroup,
  ToolbarRowSeparator,
} from '@flamboyantengineer/ui-components/toolbar-row';
import {
  createContext,
  Fragment,
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { createHooks } from '../../utils/hooks.js';
import type { DocumentMenuFeatures } from './document-menu.js';
import type { EditorContext } from './editor-context.js';
import { useEditorPart, useEditorReader } from './editor-store.js';
import type { InsertFeatures } from './insert-controls.js';
import type { ShellFeatures } from './mode-controls.js';
import { builtInToolbarGroups } from './toolbar-groups.js';
import {
  arrangeToolbar,
  type DocumentToolbarOptions,
  type ItemAvailability,
  itemAvailability,
  sameBasics,
  toolbarBasics,
  type ToolbarButtonItem,
  type ToolbarGroup,
  type ToolbarItem,
  type ToolbarMenuItem,
  visibleItemsOf,
} from './toolbar-items.js';

// The toolbar's slots, in the editor's hooks.
const hooks = createHooks('document-editor', ['toolbar-start', 'toolbar-end']);

interface DocumentToolbarProps {
  options: DocumentToolbarOptions;
  /** The template's `--doc-*` properties, which the text style previews read. */
  templateStyle: Readonly<Record<string, string>>;
  /** What the insert items offer. */
  features?: InsertFeatures | undefined;
  /** What the mode and markup controls change. */
  shell?: ShellFeatures | undefined;
  /** What the document menu acts with. */
  documentMenu?: DocumentMenuFeatures | undefined;
  /** Where the toolbar's menus say how to open them, for the editor's keys. */
  menus?: ToolbarMenus | undefined;
  className?: string | undefined;
}

/**
 * The toolbar's menus the editor's keys may open, by item id: each menu that shows and is enabled
 * holds its opener here, so a key opens the menu rather than what its entries open (DOCE-EDITOR-4.3).
 */
export type ToolbarMenus = Map<string, () => void>;

// Where the toolbar's menus hold their openers.
const MenusContext = createContext<ToolbarMenus | null>(null);

// A disabled item's tooltip names it and says why it cannot be used.
const tooltipOf = (label: string, reason: string | undefined) =>
  reason === undefined ? label : `${label}: ${reason}`;

// A button as a state shows it: drawn again only when what it shows changes, not for each state
// the chrome follows, as a key that leaves it as it was (DOCE-EDITOR-1.7).
const ToolbarButton = memo(function ToolbarButton({
  item,
  isDisabled,
  reason,
  isSelected,
  run,
}: {
  item: ToolbarButtonItem;
  isDisabled: boolean;
  reason: string | undefined;
  isSelected: boolean | undefined;
  run: () => void;
}) {
  const shared = {
    'data-item': item.id,
    size: 'sm' as const,
    preventFocusOnPress: true,
    isDisabled,
    focusableWhenDisabled: reason !== undefined,
    icon: item.icon,
    tooltip: tooltipOf(item.label, reason),
    shortcut: item.shortcut,
    ...(item.icon ? { label: item.label } : { children: item.label }),
  };
  if (isSelected !== undefined)
    return <Button {...shared} isSelected={isSelected} onChange={run} />;
  return <Button {...shared} onPress={run} />;
});

// What a button shows for a state: compared by value, so a state that leaves it as it was draws
// nothing (DOCE-EDITOR-1.7).
interface ButtonShown {
  readonly enabled: boolean;
  readonly reason: string | undefined;
  readonly pressed: boolean | undefined;
}

const sameButton = (a: ButtonShown, b: ButtonShown) =>
  a.enabled === b.enabled && a.reason === b.reason && a.pressed === b.pressed;

function ButtonItem({ item }: { item: ToolbarButtonItem }) {
  const shown = useEditorPart(
    useCallback(
      (context: EditorContext): ButtonShown => ({
        ...itemAvailability(item, context),
        pressed: item.isPressed?.(context),
      }),
      [item],
    ),
    sameButton,
  );
  // A press runs the item on the state shown last.
  const read = useEditorReader();
  const run = useCallback(() => {
    const context = read();
    if (context) item.run(context);
  }, [item, read]);
  if (!shown) return null;
  return (
    <ToolbarButton
      item={item}
      isDisabled={!shown.enabled}
      reason={shown.reason}
      isSelected={shown.pressed}
      run={run}
    />
  );
}

const NO_ENTRIES: readonly MenuEntry[] = [];
const noEntries = () => NO_ENTRIES;

const sameAvailability = (a: ItemAvailability, b: ItemAvailability) =>
  a.enabled === b.enabled && a.reason === b.reason;

// A menu as a state shows it: closed, drawn again only when it is enabled or not; open, with the
// entries of the state shown (DOCE-EDITOR-1.7).
const ToolbarMenu = memo(function ToolbarMenu({
  item,
  isDisabled,
  reason,
  isOpen,
  onOpenChange,
  entries,
}: {
  item: ToolbarMenuItem;
  isDisabled: boolean;
  /** Why the menu is disabled: its trigger says so and stays in the tab order (DOCE-EDITOR-4.14). */
  reason: string | undefined;
  /** `key` while a key of the editor opened it, so its first entry takes focus. */
  isOpen: boolean | 'key';
  onOpenChange: (open: boolean) => void;
  entries: readonly MenuEntry[];
}) {
  return (
    <DropdownMenu
      data-item={item.id}
      size="sm"
      label={item.label}
      icon={item.icon}
      iconOnly={Boolean(item.icon)}
      isDisabled={isDisabled}
      focusableWhenDisabled={reason !== undefined}
      tooltip={tooltipOf(item.label, reason)}
      isOpen={isOpen !== false}
      autoFocus={isOpen === 'key' ? 'first' : undefined}
      onOpenChange={onOpenChange}
      items={entries}
      aria-label={item.label}
    />
  );
});

function MenuItem({ item }: { item: ToolbarMenuItem }) {
  const [isOpen, setOpen] = useState<boolean | 'key'>(false);
  const menus = useContext(MenusContext);
  const shown = useEditorPart(
    useCallback((context: EditorContext) => itemAvailability(item, context), [item]),
    sameAvailability,
  );
  // Open, the menu reads its entries from every state shown; closed, it builds none.
  const entriesOf = useCallback((context: EditorContext) => item.entries(context), [item]);
  const entries = useEditorPart(isOpen === false ? noEntries : entriesOf);
  const isEnabled = shown?.enabled ?? false;
  useLayoutEffect(() => {
    if (!menus || !isEnabled) return undefined;
    const open = () => setOpen('key');
    menus.set(item.id, open);
    return () => {
      if (menus.get(item.id) === open) menus.delete(item.id);
    };
  }, [menus, item.id, isEnabled]);
  if (!shown) return null;
  return (
    <ToolbarMenu
      item={item}
      isDisabled={!shown.enabled}
      reason={shown.reason}
      isOpen={isOpen}
      onOpenChange={setOpen}
      entries={entries ?? NO_ENTRIES}
    />
  );
}

const wholeContext = (context: EditorContext) => context;

// A control the host draws from the editor's context: it alone draws for each state, in the render
// after the document's (DOCE-EDITOR-1.7).
function RenderedItem({ render }: { render: (context: EditorContext) => ReactNode }) {
  const context = useEditorPart(wholeContext);
  return context ? render(context) : null;
}

// Each item reads what it shows from the editor's store, so that only an item whose look a state
// changes draws again, while the row and its groups stay as they were.
function Item({ item }: { item: ToolbarItem }) {
  if (item.kind === 'button') return <ButtonItem item={item} />;
  if (item.kind === 'menu') return <MenuItem item={item} />;
  if (item.render) return <RenderedItem render={item.render} />;
  return item.control;
}

// The groups the editor's own items and the host's make, as the host arranges them.
function useGroups(props: DocumentToolbarProps) {
  const { options, templateStyle, features, shell, documentMenu } = props;
  const basics = useEditorPart(toolbarBasics, sameBasics);
  const { optional } = options;
  return useMemo(
    () =>
      basics
        ? arrangeToolbar(
            builtInToolbarGroups(basics.schema, basics.labels, {
              templateStyle,
              features,
              shortcuts: basics.shortcuts,
              shell,
              documentMenu,
              optional,
            }),
            options,
          )
        : [],
    [basics, templateStyle, features, shell, documentMenu, optional, options],
  );
}

// The groups with the items a state shows, the same groups while the items shown stay the same.
function useShownGroups(groups: readonly ToolbarGroup[]) {
  const select = useCallback((context: EditorContext) => visibleItemsOf(groups, context), [groups]);
  const visible = useEditorPart(select) ?? '';
  return useMemo(() => {
    let index = 0;
    return groups.flatMap((group) => {
      const items = group.items.filter(() => visible[index++] === '1');
      return items.length > 0 ? [{ ...group, items }] : [];
    });
  }, [groups, visible]);
}

// Each group's items, separated, as a toolbar row holds them.
function GroupList({ groups }: { groups: readonly ToolbarGroup[] }) {
  return groups.map((group, index) => (
    <Fragment key={group.id}>
      {index > 0 && group.divided !== false ? <ToolbarRowSeparator /> : null}
      <ToolbarRowGroup
        aria-label={group.label}
        attached={group.attached ?? false}
        data-group={group.id}
      >
        {group.items.map((item) => (
          <Item key={item.id} item={item} />
        ))}
      </ToolbarRowGroup>
    </Fragment>
  ));
}

// The row of groups, drawn again only when the groups shown change (DOCE-EDITOR-1.7).
const ToolbarGroups = memo(function ToolbarGroups({
  groups,
  options,
  label,
  className,
}: {
  groups: readonly ToolbarGroup[];
  options: DocumentToolbarOptions;
  label: string;
  className: string | undefined;
}) {
  return (
    <ToolbarRow
      showEdgeFades
      className={className}
      aria-label={label}
      justify="start"
      overflow={options.overflow ?? 'wrap'}
    >
      {options.start ? <div {...hooks.slot('toolbar-start')}>{options.start}</div> : null}
      <GroupList groups={groups} />
      {options.end ? <div {...hooks.slot('toolbar-end')}>{options.end}</div> : null}
    </ToolbarRow>
  );
});

// The groups alone, drawn again only when the groups shown change.
const ShownGroupList = memo(GroupList);

/**
 * Groups of toolbar items, as the editor's state shows them, for a row the caller draws, such as
 * the floating toolbar over the selection.
 */
export function ToolbarItemGroups({ groups }: { groups: readonly ToolbarGroup[] }) {
  return <ShownGroupList groups={useShownGroups(groups)} />;
}

const toolbarLabel = (context: EditorContext) => context.labels.toolbar;

/** The editor's toolbar, reading the state shown and running its commands on the view. */
export const DocumentToolbar = memo(function DocumentToolbar(props: DocumentToolbarProps) {
  const { options, className, menus = null } = props;
  const groups = useShownGroups(useGroups(props));
  const label = useEditorPart(toolbarLabel);
  if (label === null) return null;
  return (
    <MenusContext value={menus}>
      <ToolbarGroups groups={groups} options={options} label={label} className={className} />
    </MenusContext>
  );
});
