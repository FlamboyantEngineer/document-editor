// The layout menu: the column presets of the layout section holding the selection, which insert a
// section outside one, and the section's actions, adding one below, moving it and removing it.
// While the writer suggests, the changes no suggestion records as they are made, moving a section
// and taking columns away from one, are held back.

import {
  DeleteGlyph,
  LayoutAddBelowGlyph,
  LayoutHalvesGlyph,
  LayoutSingleGlyph,
  LayoutThirdsGlyph,
  LayoutThirdTwoThirdsGlyph,
  LayoutTwoThirdsThirdGlyph,
} from '@flamboyantengineer/ui-components/core';
import type { IconSource } from '@flamboyantengineer/ui-components/icon';
import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';
import type { Command } from 'prosemirror-state';
import {
  findLayoutSection,
  getActiveLayoutPreset,
  insertLayoutSectionBelow,
  moveLayoutSection,
  removeLayoutSection,
  setLayoutPreset,
} from '../../engine/index.js';
import { DOCUMENT_LAYOUT_PRESETS } from '../../model/index.js';
import type { EditorContext } from './editor-context.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import type { ToolbarMenuItem } from './toolbar-items.js';

const PRESET_ICONS = {
  single: LayoutSingleGlyph,
  halves: LayoutHalvesGlyph,
  'third-two-thirds': LayoutThirdTwoThirdsGlyph,
  'two-thirds-third': LayoutTwoThirdsThirdGlyph,
  thirds: LayoutThirdsGlyph,
} satisfies Readonly<Record<string, IconSource>>;

// A menu entry that runs a command, disabled while it cannot run, and while the writer suggests
// when `suggestable` is false, saying why.
function commandEntry(
  context: EditorContext,
  entry: { id: string; label: string; icon?: IconSource; suggestable?: boolean },
  command: Command,
): MenuEntry {
  const { suggestable = true, ...shown } = entry;
  const made = { ...shown, onAction: () => context.run(command) };
  if (!context.canRun(command)) return { ...made, isDisabled: true };
  if (suggestable || !context.isSuggesting) return { ...made, isDisabled: false };
  return {
    ...made,
    isDisabled: true,
    focusableWhenDisabled: true,
    description: context.labels.reasonSuggesting,
  };
}

/** The layout menu's entries: the presets, the active one selected, then the section actions. */
export function layoutEntries(context: EditorContext): MenuEntry[] {
  const { labels } = context;
  const active = getActiveLayoutPreset(context.state);
  // A suggestion records a move, or columns taken away into a section below, as text deleted in one
  // place and inserted in another, which accepting does not make the same blocks (DOCE-EDITOR-4.13).
  const columns = findLayoutSection(context.state)?.node.childCount ?? 0;
  return [
    ...DOCUMENT_LAYOUT_PRESETS.map((preset) => ({
      ...commandEntry(
        context,
        {
          id: `layout-${preset.id}`,
          label: preset.label,
          icon: PRESET_ICONS[preset.id],
          suggestable: preset.widths.length >= columns,
        },
        setLayoutPreset(preset.id),
      ),
      isSelected: active === preset.id,
    })),
    { type: 'separator', id: 'layout-actions' },
    commandEntry(
      context,
      { id: 'layout-section-below', label: labels.layoutSectionBelow, icon: LayoutAddBelowGlyph },
      insertLayoutSectionBelow,
    ),
    commandEntry(
      context,
      { id: 'layout-section-up', label: labels.moveLayoutSectionUp, suggestable: false },
      moveLayoutSection(-1),
    ),
    commandEntry(
      context,
      { id: 'layout-section-down', label: labels.moveLayoutSectionDown, suggestable: false },
      moveLayoutSection(1),
    ),
    commandEntry(
      context,
      { id: 'layout-section-remove', label: labels.removeLayoutSection, icon: DeleteGlyph },
      removeLayoutSection,
    ),
  ];
}

/** The layout menu, shown while the schema has layout sections. */
export function layoutItem(labels: DocumentEditorLabels): ToolbarMenuItem {
  return {
    kind: 'menu',
    id: 'layout',
    label: labels.layoutMenu,
    icon: LayoutHalvesGlyph,
    entries: layoutEntries,
    isVisible: (context) => Boolean(context.state.schema.nodes.layout_section),
  };
}
