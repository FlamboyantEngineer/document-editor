// The entries of a menu a reader can run: those disabled are left out, a submenu with nothing left
// goes with them, and the separators that no longer separate anything go too.

import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';

// The separators between entries only: none first, last or beside another.
function separating(entries: readonly MenuEntry[]): MenuEntry[] {
  const kept: MenuEntry[] = [];
  for (const entry of entries) {
    const last = kept.at(-1);
    if (entry.type === 'separator' && (!last || last.type === 'separator')) continue;
    kept.push(entry);
  }
  if (kept.at(-1)?.type === 'separator') kept.pop();
  return kept;
}

/** The entries that can run, through sections and submenus (DOCE-EDITOR-3.1). */
export function runnableEntries(entries: readonly MenuEntry[]): MenuEntry[] {
  const kept = entries.flatMap((entry): MenuEntry[] => {
    if (entry.type === 'separator') return [entry];
    if (entry.type === 'section') {
      const items = runnableEntries(entry.items);
      return items.length > 0 ? [{ ...entry, items }] : [];
    }
    if (entry.isDisabled) return [];
    if (!entry.items) return [entry];
    const items = runnableEntries(entry.items);
    return items.length > 0 ? [{ ...entry, items }] : [];
  });
  return separating(kept);
}
