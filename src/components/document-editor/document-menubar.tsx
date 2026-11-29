// The editor's menubar above its toolbar: File, Edit, View, Insert, Format and Tools, from the
// base library's `Menubar`, each menu built from the editor's commands (`menubarMenus`).

import { Menubar, MenubarMenu } from '@flamboyantengineer/ui-components/menubar';
import { memo, useCallback, useMemo, useRef } from 'react';
import { createHooks } from '../../utils/hooks.js';
import type { EditorContext } from './editor-context.js';
import { useEditorPart, useEditorReader } from './editor-store.js';
import type { InsertFeatures } from './insert-controls.js';
import {
  type DocumentMenu,
  type DocumentMenubarOptions,
  type MenubarFeatures,
  menubarMenus,
} from './menubar-menus.js';
import { builtInToolbarGroups } from './toolbar-groups.js';
import { ALL_OPTIONAL, sameBasics, toolbarBasics } from './toolbar-items.js';

const hooks = createHooks('document-editor', ['menubar']);

// What a menubar with every menu closed reads from a state: nothing, so it draws for none.
const CLOSED = null;

/**
 * The menubar, reading the editor's state from its store. A closed menu shows its label and builds
 * nothing; the open one builds its entries from the state shown last, and again for each state the
 * editor shows while it stays open (DOCE-EDITOR-4.10).
 */
export const DocumentMenubar = memo(function DocumentMenubar({
  templateStyle,
  features,
  options,
  menus,
}: {
  templateStyle: Readonly<Record<string, string>>;
  features: InsertFeatures;
  options: DocumentMenubarOptions;
  menus: Omit<MenubarFeatures, 'groups'>;
}) {
  const basics = useEditorPart(toolbarBasics, sameBasics);
  const read = useEditorReader();
  const { shell } = menus;
  const built = useMemo(() => {
    const context = read();
    if (!basics || !context) return null;
    const groups = builtInToolbarGroups(basics.schema, basics.labels, {
      templateStyle,
      features,
      shortcuts: basics.shortcuts,
      shell,
      optional: ALL_OPTIONAL,
    });
    return { labels: basics.labels, menus: menubarMenus(context, { ...menus, groups }, options) };
  }, [basics, read, templateStyle, features, shell, menus, options]);
  // Whether a menu built its entries since the bar last drew: then one is open, and the bar draws
  // again for each state, so the open menu builds its entries from it. A bar drawn with every menu
  // closed clears it, and the states after draw nothing.
  const open = useRef(false);
  open.current = false;
  useEditorPart(useCallback((context: EditorContext) => (open.current ? context : CLOSED), []));
  if (!built) return null;
  const entriesOf = (menu: DocumentMenu) => () => {
    open.current = true;
    const context = read();
    return context ? menu.entries(context) : [];
  };
  return (
    <Menubar {...hooks.slot('menubar')} aria-label={built.labels.menubar} size="sm">
      {built.menus.map((menu) => (
        <MenubarMenu key={menu.id} label={menu.label} items={entriesOf(menu)} />
      ))}
    </Menubar>
  );
});
