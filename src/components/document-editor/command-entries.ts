// Menu entries that run an editor command: enabled where the command applies, and, while the
// writer suggests, where suggest mode would make its change (DOCE-SUGGESTIONS-1.18).

import type { MenuEntry, MenuItemEntry } from '@flamboyantengineer/ui-components/menu';
import type { Command } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

/** Runs a command on the view's latest state, then returns focus to the document. */
export function runCommand(view: EditorView, command: Command): void {
  command(view.state, view.dispatch, view);
  view.focus();
}

// The command each entry `commandEntry` made runs, so a menu can dry-run it while the writer
// suggests (`heldWhileSuggesting`). Weak: an entry's command goes with the entry.
const entryCommands = new WeakMap<MenuEntry, Command>();

/** A menu item that runs `command`, disabled while it would not apply. */
export function commandEntry(
  view: EditorView,
  entry: Omit<MenuItemEntry, 'onAction' | 'isDisabled'>,
  command: Command,
): MenuItemEntry {
  const made: MenuItemEntry = {
    ...entry,
    isDisabled: !command(view.state, undefined, view),
    onAction: () => runCommand(view, command),
  };
  entryCommands.set(made, command);
  return made;
}

/**
 * Entries made by `commandEntry` whose command `makes` says suggest mode refuses where the writer
 * is, disabled with `reason`, and a submenu all of whose entries are, so a writer who suggests is
 * not offered what would only be refused (DOCE-SUGGESTIONS-1.18). Others stay as they are.
 */
export function heldWhileSuggesting(
  entries: readonly MenuEntry[],
  makes: (command: Command) => boolean,
  reason: string,
): MenuEntry[] {
  const held = { isDisabled: true, focusableWhenDisabled: true, description: reason } as const;
  return entries.map((entry): MenuEntry => {
    if (entry.type === 'separator') return entry;
    if (entry.type === 'section')
      return { ...entry, items: heldWhileSuggesting(entry.items, makes, reason) };
    if (entry.isDisabled) return entry;
    if (entry.items) {
      const items = heldWhileSuggesting(entry.items, makes, reason);
      const none = items.every(
        (item) => item.type !== 'separator' && item.type !== 'section' && item.isDisabled === true,
      );
      return none ? { ...entry, items, ...held } : { ...entry, items };
    }
    const command = entryCommands.get(entry);
    return command && !makes(command) ? { ...entry, ...held } : entry;
  });
}
