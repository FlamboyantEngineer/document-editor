import type { MenuEntry, MenuItemEntry } from '@flamboyantengineer/ui-components/menu';

/** Whether a menu entry is an item, not a section or a separator. */
export const isMenuItem = (entry: MenuEntry): entry is MenuItemEntry =>
  entry.type !== 'section' && entry.type !== 'separator';

/** The menu's item with the id, failing the test when it has none. */
export function menuItem(entries: readonly MenuEntry[], id: string): MenuItemEntry {
  const found = entries.filter(isMenuItem).find((entry) => entry.id === id);
  if (!found) throw new Error(`No ${id} entry.`);
  return found;
}
