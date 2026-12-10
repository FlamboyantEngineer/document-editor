// The toolbar's command items: a button that runs a command, and the character formats and lists,
// each pressed while it holds for the selection.

import {
  BoldGlyph,
  CodeGlyph,
  ItalicGlyph,
  ListBulletGlyph,
  ListNumberedGlyph,
  ListTaskGlyph,
  StrikethroughGlyph,
  SubscriptGlyph,
  SuperscriptGlyph,
  UnderlineGlyph,
} from '@flamboyantengineer/ui-components/core';
import { toggleMark } from 'prosemirror-commands';
import type { MarkType, NodeType, Schema } from 'prosemirror-model';
import { liftListItem } from 'prosemirror-schema-list';
import type { Command, EditorState } from 'prosemirror-state';
import { bodyListsMatch, liftBodyLists } from '../../engine/body-list.js';
import { isBodySelection } from '../../engine/body-selection.js';
import { isInChecklist } from '../../engine/checklists.js';
import { wrapInListAndJoin } from '../../engine/editing-commands.js';
import {
  formatShortcutLabel,
  type ShortcutId,
  type ShortcutTable,
  toggleChecklist,
} from '../../engine/index.js';
import { visitSelectedNodes } from '../../engine/selected-nodes.js';
import { keptByShape } from '../../engine/shape-kept.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import type { ToolbarButtonItem, ToolbarItem } from './toolbar-items.js';

type Labelled =
  'bold' | 'italic' | 'underline' | 'strikethrough' | 'code' | 'superscript' | 'subscript';

const MARKS = [
  { id: 'bold', name: 'strong', icon: BoldGlyph },
  { id: 'italic', name: 'em', icon: ItalicGlyph },
  { id: 'underline', name: 'underline', icon: UnderlineGlyph },
  { id: 'strikethrough', name: 'strike', icon: StrikethroughGlyph },
  { id: 'code', name: 'code', icon: CodeGlyph },
  { id: 'superscript', name: 'superscript', icon: SuperscriptGlyph },
  { id: 'subscript', name: 'subscript', icon: SubscriptGlyph },
] as const satisfies readonly { id: Labelled & ShortcutId; name: string; icon: unknown }[];

const LISTS = [
  { id: 'bullet-list', name: 'bullet_list', icon: ListBulletGlyph, label: 'bulletList' },
  { id: 'numbered-list', name: 'ordered_list', icon: ListNumberedGlyph, label: 'numberedList' },
] as const;

// Whether a mark holds over the whole selection, or is one the caret types with.
export function isMarkActive(state: EditorState, type: MarkType): boolean {
  const { empty, $from } = state.selection;
  if (empty) return Boolean(type.isInSet(state.storedMarks ?? $from.marks()));
  // A range is in a format only when all of its text is.
  let text = false;
  let every = true;
  visitSelectedNodes(state, (node) => {
    if (!every || !node.isText) return every;
    text = true;
    every = Boolean(type.isInSet(node.marks));
    return false;
  });
  return text && every;
}

// Whether the innermost list holding the selection is of a type.
function isInList(state: EditorState, type: NodeType): boolean {
  if (isBodySelection(state.selection)) return bodyListsMatch(state, type);
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === 'bullet_list' || node.type.name === 'ordered_list') {
      return node.type === type && !isInChecklist(state);
    }
  }
  return false;
}

/** A button item that runs a command, disabled while it cannot run. */
export function commandItem(
  item: Omit<ToolbarButtonItem, 'kind' | 'run' | 'isEnabled'>,
  command: Command,
): ToolbarButtonItem {
  return {
    ...item,
    kind: 'button',
    run: (context) => context.run(command),
    isEnabled: (context) => context.canRun(command),
  };
}

/** The character format items the schema has. */
export function markItems(schema: Schema, labels: DocumentEditorLabels, shortcuts: ShortcutTable) {
  return MARKS.flatMap(({ id, name, icon }): ToolbarItem[] => {
    const type = schema.marks[name];
    if (!type) return [];
    return [
      commandItem(
        {
          id,
          label: labels[id],
          icon,
          shortcut: formatShortcutLabel(shortcuts, id),
          isPressed: (context) => isMarkActive(context.state, type),
        },
        toggleMark(type),
      ),
    ];
  });
}

/**
 * A list button's command: it wraps the selection in a list of `type`, joined with one beside it, or,
 * while the selection is in such a list, lifts the items out of it.
 */
export function listCommand(type: NodeType, item: NodeType): Command {
  return (current, dispatch, view) => {
    if (!isInList(current, type)) return wrapInListAndJoin(type)(current, dispatch, view);
    const lift = isBodySelection(current.selection) ? liftBodyLists : liftListItem(item);
    return lift(current, dispatch, view);
  };
}

/** The bulleted and numbered list items, each lifting the items out while pressed. */
export function listItems(schema: Schema, labels: DocumentEditorLabels, shortcuts: ShortcutTable) {
  const item = schema.nodes.list_item;
  return LISTS.flatMap(({ id, name, icon, label }): ToolbarItem[] => {
    const type = schema.nodes[name];
    if (!type || !item) return [];
    // Whether it can run reads the content around the selection's blocks, not their text, so a
    // letter typed keeps the answer.
    const command = keptByShape(listCommand(type, item));
    return [
      commandItem(
        {
          id,
          label: labels[label],
          icon,
          shortcut: formatShortcutLabel(shortcuts, id),
          isPressed: (context) => isInList(context.state, type),
          suggestable: false,
        },
        command,
      ),
    ];
  });
}

/** The checklist item: makes the list a checklist, or a checklist a bulleted list, while pressed. */
export function checklistItems(
  schema: Schema,
  labels: DocumentEditorLabels,
  shortcuts: ShortcutTable,
): ToolbarItem[] {
  const bullets = schema.nodes.bullet_list;
  if (!bullets || !schema.nodes.list_item?.spec.attrs?.checked) return [];
  return [
    commandItem(
      {
        id: 'checklist',
        label: labels.checklist,
        icon: ListTaskGlyph,
        shortcut: formatShortcutLabel(shortcuts, 'checklist'),
        isPressed: (context) => isInChecklist(context.state),
        suggestable: false,
      },
      toggleChecklist(bullets),
    ),
  ];
}
