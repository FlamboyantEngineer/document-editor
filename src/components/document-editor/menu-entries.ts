// Menu entries the menubar's menus share: whether an entry is disabled, and why, and the marks
// Format offers beside the toolbar's.

import { CodeGlyph } from '@flamboyantengineer/ui-components/core';
import type { MenuEntry, MenuItemEntry } from '@flamboyantengineer/ui-components/menu';
import { toggleMark } from 'prosemirror-commands';
import { clearFormatting, formatShortcutLabel, getShortcuts } from '../../engine/index.js';
import { type EditorContext, unavailableReason } from './editor-context.js';

/** Whether a menu entry is disabled, and why. */
export type EntryAvailability = Pick<
  MenuItemEntry,
  'isDisabled' | 'focusableWhenDisabled' | 'description'
>;

/** An entry disabled while there is a reason, which it shows and stays focusable to tell. */
export function disabledFor(reason: string | undefined): EntryAvailability {
  if (reason === undefined) return { isDisabled: false, focusableWhenDisabled: false };
  return { isDisabled: true, focusableWhenDisabled: true, description: reason };
}

/** Whether an entry is disabled, and why when the writer cannot change the document there. */
export function unavailable(context: EditorContext, disabled: boolean): EntryAvailability {
  const reason = disabled ? unavailableReason(context) : undefined;
  const availability: EntryAvailability = {
    isDisabled: disabled,
    focusableWhenDisabled: reason !== undefined,
  };
  if (reason !== undefined) availability.description = reason;
  return availability;
}

/**
 * Format's marks the toolbar draws elsewhere: inline code, the code menu's first entry, and
 * clearing every format, which only the context menu and the keys offer there (DOCE-EDITOR-4.10).
 */
export function markEntries(context: EditorContext): MenuEntry[] {
  const { labels } = context;
  const editable = context.isEditable && !context.locked;
  const shortcuts = getShortcuts(context.state);
  const type = context.state.schema.marks.code;
  const code: MenuEntry[] = type
    ? [
        {
          id: 'inline-code',
          label: labels.inlineCode,
          icon: CodeGlyph,
          shortcut: formatShortcutLabel(shortcuts, 'code'),
          ...unavailable(context, !editable || !context.canRun(toggleMark(type))),
          onAction: () => context.run(toggleMark(type)),
        },
      ]
    : [];
  return [
    ...code,
    {
      id: 'clear-formatting',
      label: labels.clearFormatting,
      shortcut: formatShortcutLabel(shortcuts, 'clear-formatting'),
      ...unavailable(context, !editable || !context.canRun(clearFormatting)),
      onAction: () => context.run(clearFormatting),
    },
  ];
}

/** The toolbar's marks that Insert offers instead of Format: a link is inserted. */
export const MOVED_TO_INSERT = ['link'];
