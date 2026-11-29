// The symbol picker of the toolbar's insert group: a button opening a grid of characters by
// category, shown in the font of the text at the caret, inserting the one picked.

import { Button } from '@flamboyantengineer/ui-components/button';
import type { CharacterGridCategory } from '@flamboyantengineer/ui-components/character-grid';
import { SpecialCharacterGlyph } from '@flamboyantengineer/ui-components/core';
import { Popover, PopoverTrigger } from '@flamboyantengineer/ui-components/popover';
import { lazy, Suspense, useCallback, useState } from 'react';
import { insertCharacter } from '../../engine/index.js';
import type { EditorContext } from './editor-context.js';
import { SURFACE_LOADERS } from './lazy-surfaces.js';
import { useCommandShown, usePopoverCommand } from './popover-command.js';

// The grid loads the first time the picker opens, so the editor's own code does not carry it
// (DOCE-ENTRY-2.2).
const CharacterGrid = /* @__PURE__ */ lazy(async () => ({
  default: (await SURFACE_LOADERS.symbols()).CharacterGrid,
}));

// The look of the text at the caret, which the characters show in.
function lookAtCaret({ view }: EditorContext) {
  if (!view) return {};
  const { node } = view.domAtPos(view.state.selection.from);
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  const window = element?.ownerDocument.defaultView;
  if (!element || !window) return {};
  const style = window.getComputedStyle(element);
  return {
    fontFamily: style.fontFamily || undefined,
    fontWeight: style.fontWeight || undefined,
    fontStyle: style.fontStyle || undefined,
    color: style.color || undefined,
  };
}

// The symbols' grid is eight characters wide.
const COLUMNS = 8;

// Whether a character can go at the selection.
const ANY_CHARACTER = insertCharacter('Ω');

/** The symbol picker: a button opening the characters, eight to a row, in the look of the text at the caret. */
export function SymbolButton({ symbols }: { symbols: readonly CharacterGridCategory[] }) {
  const { isOpen, setOpen, choose, read } = usePopoverCommand();
  const shown = useCommandShown(ANY_CHARACTER);
  // The look of the text at the caret as the picker opens.
  const [look, setLook] = useState<ReturnType<typeof lookAtCaret>>({});
  const open = useCallback(
    (next: boolean) => {
      const context = read();
      if (next && context) setLook(lookAtCaret(context));
      setOpen(next);
    },
    [read, setOpen],
  );
  if (!shown) return null;
  const { labels, reason } = shown;
  const isDisabled = !shown.enabled;
  // Disabled, the button stays focusable and says why in its tooltip, as the toolbar's buttons do.
  return (
    <PopoverTrigger isOpen={isOpen && !isDisabled} onOpenChange={open}>
      <Button
        data-item="symbol"
        label={labels.symbol}
        tooltip={reason === undefined ? labels.symbol : `${labels.symbol}: ${reason}`}
        size="sm"
        icon={SpecialCharacterGlyph}
        isDisabled={isDisabled}
        focusableWhenDisabled={reason !== undefined}
      />
      <Popover placement="bottom start" aria-label={labels.symbol} isNonModal>
        <Suspense fallback={null}>
          <CharacterGrid
            aria-label={labels.symbol}
            categories={symbols}
            {...look}
            columns={COLUMNS}
            autoFocus
            onSelect={({ char }) => {
              choose(insertCharacter(char));
            }}
          />
        </Suspense>
      </Popover>
    </PopoverTrigger>
  );
}
