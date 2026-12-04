// The editing mode and markup controls: menus, in the toolbar and the View menu, that switch how the
// writer works in the document and how suggestions show. The host holds both and is told of each
// choice; a mode it does not offer now is disabled with its reason.

import {
  Bars3BarGlyph,
  BookOpenGlyph,
  ChatBubbleGlyph,
  CodeGlyph,
  EditGlyph,
  EyeGlyph,
  MenuGlyph,
} from '@flamboyantengineer/ui-components/core';
import { DropdownMenu } from '@flamboyantengineer/ui-components/dropdown-menu';
import type { IconSource } from '@flamboyantengineer/ui-components/icon';
import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';
import { listPeers } from '../../engine/presence.js';
import type { EditingMode } from '../../host/index.js';
import type { DocumentMarkup, EditorContext } from './editor-context.js';
import { useEditorPart } from './editor-store.js';
import { DocumentPresence } from './presence-avatars.js';
import type { ShellLabels } from './shell-labels.js';
import type { ToolbarItem } from './toolbar-items.js';

/** What the mode and markup controls change, given while the host offers each. */
export interface ShellFeatures {
  readonly onModeChange?: ((mode: EditingMode) => void) | undefined;
  /** Why a mode is unavailable, by mode. */
  readonly modeReasons?: Readonly<Partial<Record<EditingMode, string>>> | undefined;
  readonly onMarkupChange?: ((markup: DocumentMarkup) => void) | undefined;
  /** Why a markup is unavailable, by markup. */
  readonly markupReasons?: Readonly<Partial<Record<DocumentMarkup, string>>> | undefined;
  /**
   * The modes the mode menu lists, in order. Defaults to editing, suggesting and reading
   * (`DEFAULT_MODES`); commenting is listed only when named. The current mode is listed always.
   */
  readonly modes?: readonly EditingMode[] | undefined;
}

/** The modes the mode menu lists by default. */
const DEFAULT_MODES: readonly EditingMode[] = ['edit', 'suggest', 'read'];

// Each mode's icon, on its entry and on the trigger while it is the current one.
const MODE_ICONS: Record<EditingMode, IconSource> = {
  edit: EditGlyph,
  suggest: ChatBubbleGlyph,
  comment: EyeGlyph,
  read: BookOpenGlyph,
};

const MODE_LABELS = {
  edit: 'editingMode',
  suggest: 'suggestingMode',
  comment: 'commentingMode',
  read: 'readingMode',
} as const satisfies Record<EditingMode, string>;

// The markup choices, from none to the most: no markup shows the document as if accepted, change
// bars mark each changed block beside it, and inline shows every suggestion's markup.
const MARKUPS = [
  { markup: 'final', label: 'markupNone', icon: MenuGlyph },
  { markup: 'simple', label: 'markupBars', icon: Bars3BarGlyph },
  { markup: 'all', label: 'markupInline', icon: CodeGlyph },
] as const satisfies readonly {
  markup: DocumentMarkup;
  label: keyof ShellLabels;
  icon: IconSource;
}[];

// What the mode and markup menus show of the editor.
type ModeShown = Pick<EditorContext, 'mode' | 'labels'>;
type MarkupShown = Pick<EditorContext, 'markup' | 'labels'>;

/** The modes as menu entries: the current one selected, an unavailable one disabled with why. */
export function modeEntries(
  context: ModeShown,
  { onModeChange, modeReasons = {}, modes = DEFAULT_MODES }: ShellFeatures,
): MenuEntry[] {
  const listed = modes.includes(context.mode) ? modes : [...modes, context.mode];
  return listed.map((mode) => {
    const reason = mode === context.mode ? undefined : modeReasons[mode];
    return {
      id: `mode-${mode}`,
      label: context.labels[MODE_LABELS[mode]],
      icon: MODE_ICONS[mode],
      isSelected: context.mode === mode,
      isDisabled: reason !== undefined,
      focusableWhenDisabled: reason !== undefined,
      ...(reason === undefined ? {} : { description: reason }),
      onAction: () => onModeChange?.(mode),
    };
  });
}

/** The markup choices as menu entries: the current one selected, an unavailable one disabled with why. */
export function markupEntries(
  context: MarkupShown,
  { onMarkupChange, markupReasons = {} }: ShellFeatures,
) {
  return MARKUPS.map(({ markup, label, icon }): MenuEntry => {
    const reason = markup === context.markup ? undefined : markupReasons[markup];
    return {
      id: `markup-${markup}`,
      label: context.labels[label],
      icon,
      isSelected: context.markup === markup,
      isDisabled: reason !== undefined,
      focusableWhenDisabled: reason !== undefined,
      ...(reason === undefined ? {} : { description: reason }),
      onAction: () => onMarkupChange?.(markup),
    };
  });
}

// The markup shown: `original`, which no choice offers, reads as no markup.
const markupShown = (markup: DocumentMarkup) =>
  MARKUPS.find((each) => each.markup === markup) ?? MARKUPS[0];

// What the menus show of the editor, each compared by value.
const sameMode = (a: ModeShown, b: ModeShown) => a.mode === b.mode && a.labels === b.labels;
const sameMarkup = (a: MarkupShown, b: MarkupShown) =>
  a.markup === b.markup && a.labels === b.labels;

const selectMode = ({ mode, labels }: EditorContext): ModeShown => ({ mode, labels });
const selectMarkup = ({ markup, labels }: EditorContext): MarkupShown => ({ markup, labels });

// The mode menu, showing the current mode; it draws again only when the mode or labels change.
function ModeMenu({ features }: { readonly features: ShellFeatures }) {
  const shown = useEditorPart(selectMode, sameMode);
  if (!shown) return null;
  const { mode, labels } = shown;
  const label = labels[MODE_LABELS[mode]];
  return (
    <DropdownMenu
      data-item="mode"
      size="sm"
      iconOnly
      icon={MODE_ICONS[mode]}
      label={label}
      tooltip={`${labels.editingModeControl}: ${label}`}
      triggerLabel={`${labels.editingModeControl} ${label}`}
      aria-label={labels.editingModeControl}
      items={modeEntries(shown, features)}
    />
  );
}

// The markup menu, showing the markup chosen; it draws again only when the markup or labels change.
function MarkupMenu({ features }: { readonly features: ShellFeatures }) {
  const shown = useEditorPart(selectMarkup, sameMarkup);
  if (!shown) return null;
  const { icon, label: name } = markupShown(shown.markup);
  const { labels } = shown;
  const label = labels[name];
  return (
    <DropdownMenu
      data-item="markup"
      size="sm"
      iconOnly
      icon={icon}
      label={label}
      tooltip={`${labels.markup}: ${label}`}
      triggerLabel={`${labels.markup} ${label}`}
      aria-label={labels.markup}
      items={markupEntries(shown, features)}
    />
  );
}

/**
 * The status bar's mode while the host offers the modes: the mode's name, and while the reader
 * reads or comments, a menu of the modes under it, so the control that left editing is where they
 * read it (DOCE-EDITOR-4.32).
 */
export function ModeStatus({ features }: { readonly features: ShellFeatures }) {
  const shown = useEditorPart(selectMode, sameMode);
  if (!shown) return null;
  const { mode, labels } = shown;
  const label = labels[MODE_LABELS[mode]];
  if (mode === 'edit' || mode === 'suggest') return <span>{label}</span>;
  return (
    <DropdownMenu
      data-item="mode-status"
      size="sm"
      variant="ghost"
      label={label}
      triggerLabel={`${labels.editingModeControl} ${label}`}
      placement="top start"
      items={modeEntries(shown, features)}
    />
  );
}

/**
 * The other people in the document, then the mode and markup menus, each showing what it chose,
 * while the host offers it (DOCE-COLLAB-1.3).
 */
export function shellItems(features: ShellFeatures): ToolbarItem[] {
  return [
    {
      kind: 'custom' as const,
      id: 'presence',
      isVisible: (context: EditorContext) => listPeers(context.state).length > 0,
      control: (
        <span data-item="presence">
          <DocumentPresence />
        </span>
      ),
    },
    ...(features.onModeChange
      ? [{ kind: 'custom' as const, id: 'mode', control: <ModeMenu features={features} /> }]
      : []),
    ...(features.onMarkupChange
      ? [{ kind: 'custom' as const, id: 'markup', control: <MarkupMenu features={features} /> }]
      : []),
  ];
}
