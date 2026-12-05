// The symbol picker of the toolbar's insert group: a button opening a grid of characters by
// category, shown in the font of the text at the caret, inserting the one picked. The menus open
// the same grid in a dialog (`SymbolDialog`).

import { Button } from '@flamboyantengineer/ui-components/button';
import type { CharacterGridCategory } from '@flamboyantengineer/ui-components/character-grid';
import { SpecialCharacterGlyph } from '@flamboyantengineer/ui-components/core';
import { Popover, PopoverTrigger } from '@flamboyantengineer/ui-components/popover';
import type { EditorView } from 'prosemirror-view';
import { lazy, Suspense, useCallback, useState } from 'react';
import { insertCharacter } from '../../engine/index.js';
import { isElement } from '../../utils/is-element.js';
import { SURFACE_LOADERS } from './lazy-surfaces.js';
import { useCommandShown, usePopoverCommand } from './popover-command.js';

// The grid loads the first time the picker opens, so the editor's own code does not carry it
// (DOCE-ENTRY-2.2).
const CharacterGrid = /* @__PURE__ */ lazy(async () => ({
  default: (await SURFACE_LOADERS.symbols()).CharacterGrid,
}));

/** The look of the text at the caret, which the characters show in. */
export function lookAtCaret(view: EditorView | null) {
  if (!view) return {};
  const { node } = view.domAtPos(view.state.selection.from);
  const element = isElement(node) ? node : node.parentElement;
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

/** The characters, eight to a row, in a look, loaded the first time it shows; picking one chooses it. */
export function SymbolGrid({
  label,
  symbols,
  look,
  onChoose,
}: {
  label: string;
  symbols: readonly CharacterGridCategory[];
  look: ReturnType<typeof lookAtCaret>;
  onChoose: (char: string) => void;
}) {
  return (
    <Suspense fallback={null}>
      <CharacterGrid
        aria-label={label}
        categories={symbols}
        {...look}
        columns={COLUMNS}
        autoFocus
        onSelect={({ char }) => onChoose(char)}
      />
    </Suspense>
  );
}

/** The symbol picker: a button opening the characters, eight to a row, in the look of the text at the caret. */
export function SymbolButton({ symbols }: { symbols: readonly CharacterGridCategory[] }) {
  const { isOpen, setOpen, choose, read } = usePopoverCommand();
  const shown = useCommandShown(ANY_CHARACTER);
  // The look of the text at the caret as the picker opens.
  const [look, setLook] = useState<ReturnType<typeof lookAtCaret>>({});
  const open = useCallback(
    (next: boolean) => {
      const context = read();
      if (next && context) setLook(lookAtCaret(context.view));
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
        <SymbolGrid
          label={labels.symbol}
          symbols={symbols}
          look={look}
          onChoose={(char) => choose(insertCharacter(char))}
        />
      </Popover>
    </PopoverTrigger>
  );
}
