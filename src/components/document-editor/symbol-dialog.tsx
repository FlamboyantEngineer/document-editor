// The symbol picker as a dialog, which the menubar and the slash menu open: the toolbar's grid of
// characters, in the look of the text at the caret, inserting the one picked and closing.

import type { CharacterGridCategory } from '@flamboyantengineer/ui-components/character-grid';
import { SpecialCharacterGlyph } from '@flamboyantengineer/ui-components/core';
import type { MenuItemEntry } from '@flamboyantengineer/ui-components/menu';
import { useState } from 'react';
import { insertCharacter } from '../../engine/index.js';
import { runCommand } from './command-entries.js';
import { type DialogProps, EditorModal, titleOf } from './dialog-parts.js';
import { type EditorContext, unavailableReason } from './editor-context.js';
import { lookAtCaret, SymbolGrid } from './symbol-button.js';

/** The symbol dialog: picking a character inserts it at the selection and closes the dialog. */
export function SymbolDialog({
  view,
  labels,
  onClose,
  symbols,
}: DialogProps & { symbols: readonly CharacterGridCategory[] }) {
  const [look] = useState(() => lookAtCaret(view));
  return (
    <EditorModal
      view={view}
      onClose={onClose}
      data-dialog="symbol"
      size="sm"
      title={titleOf(labels.symbol)}
    >
      {({ close }) => (
        <SymbolGrid
          label={labels.symbol}
          symbols={symbols}
          look={look}
          onChoose={(char) => {
            close();
            runCommand(view, insertCharacter(char));
          }}
        />
      )}
    </EditorModal>
  );
}

// Whether a character can go at the selection.
const ANY_CHARACTER = insertCharacter('Ω');

/**
 * The symbol picker as a menu entry, which opens it in a dialog, since a menu cannot hold its grid
 * (DOCE-EDITOR-4.10).
 */
export const symbolEntry = (context: EditorContext): MenuItemEntry => {
  const enabled = context.canRun(ANY_CHARACTER);
  const reason = enabled ? undefined : unavailableReason(context);
  const menuItemEntry: MenuItemEntry = {
    id: 'symbol',
    label: context.labels.symbolMenuEntry,
    icon: SpecialCharacterGlyph,
    isDisabled: !enabled,
    focusableWhenDisabled: reason !== undefined,
  };
  if (reason !== undefined) menuItemEntry.description = reason;
  menuItemEntry.onAction = () => context.openDialog({ kind: 'symbol' });
  return menuItemEntry;
};
