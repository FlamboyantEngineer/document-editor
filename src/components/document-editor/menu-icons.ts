// Lines up a menu's labels: where some of a menu's items draw an icon, the others start their label
// where an icon's label starts, so no label sits further left than its neighbours'.

import type { MenuEntry, MenuItemEntry } from '@flamboyantengineer/ui-components/menu';

// The items of a list of entries, through its sections, without its separators.
const itemsOf = (entries: readonly MenuEntry[]): MenuItemEntry[] =>
  entries.flatMap((entry) => {
    if (entry.type === 'separator') return [];
    return entry.type === 'section' ? itemsOf(entry.items) : [entry];
  });

/**
 * The entries with each item without an icon inset while another item of the same menu has one
 * (DOCE-EDITOR-4.10); a submenu lines up its own items.
 */
export function alignMenuIcons(entries: readonly MenuEntry[]): MenuEntry[] {
  const hasIcons = itemsOf(entries).some((entry) => entry.icon);
  const inset = (on: boolean) => (hasIcons && on ? { inset: true } : {});
  const align = (entry: MenuEntry): MenuEntry => {
    if (entry.type === 'separator') return entry;
    if (entry.type === 'section')
      return { ...entry, ...inset(entry.title !== undefined), items: entry.items.map(align) };
    const items = entry.items ? { items: alignMenuIcons(entry.items) } : {};
    return { ...entry, ...items, ...inset(!entry.icon) };
  };
  return entries.map(align);
}
