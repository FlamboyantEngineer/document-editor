// The commands the shortcut table's document actions run, bound to the table's keys for the
// document's keymap.

import { chainCommands, selectAll, toggleMark } from 'prosemirror-commands';
import type { Schema } from 'prosemirror-model';
import type { Command } from 'prosemirror-state';
import { setTextblockType } from './block-type.js';
import { selectAllInCaption } from './caption-editing.js';
import { checklistCommands } from './checklists.js';
import { insertCodeBlock } from './code-commands.js';
import {
  clearFormatting,
  insertPageBreak,
  selectBody,
  wrapInListAndJoin,
} from './editing-commands.js';
import { insertFootnote } from './footnotes.js';
import type { KeyCommands } from './key-commands.js';
import { isShortcutId, type ShortcutId, type ShortcutTable } from './shortcuts.js';
import { insertTable } from './tables.js';
import { redoCommand, undoCommand } from './undo-commands.js';

/** Selects a caption first, the active region or document bodies next, and a flat document whole. */
export const selectDocumentContent: Command = chainCommands(
  selectAllInCaption,
  selectBody,
  selectAll,
);

// The commands of the table's document actions the schema has, by id.
function markCommands(schema: Schema): Partial<Record<ShortcutId, Command>> {
  const commands: Partial<Record<ShortcutId, Command>> = {};
  const marks = [
    ['bold', 'strong'],
    ['italic', 'em'],
    ['underline', 'underline'],
    ['strikethrough', 'strike'],
    ['superscript', 'superscript'],
    ['subscript', 'subscript'],
    ['code', 'code'],
  ] as const;
  for (const [id, name] of marks) {
    const type = schema.marks[name];
    if (type) commands[id] = toggleMark(type);
  }
  return commands;
}

// Each heading level, with the action that makes a block a heading of it.
const HEADINGS = [
  [1, 'heading-1'],
  [2, 'heading-2'],
  [3, 'heading-3'],
  [4, 'heading-4'],
  [5, 'heading-5'],
  [6, 'heading-6'],
] as const;

function blockCommands(schema: Schema): Partial<Record<ShortcutId, Command>> {
  const commands: Partial<Record<ShortcutId, Command>> = {};
  const { heading, paragraph, bullet_list: bullets, ordered_list: ordered } = schema.nodes;
  if (heading) {
    for (const [level, id] of HEADINGS) commands[id] = setTextblockType(heading, { level });
  }
  if (paragraph) commands.paragraph = setTextblockType(paragraph);
  if (bullets) commands['bullet-list'] = wrapInListAndJoin(bullets);
  if (ordered) commands['numbered-list'] = wrapInListAndJoin(ordered);
  return commands;
}

// The table's document actions: those the keymap runs as commands.
function shortcutCommands(schema: Schema): Partial<Record<ShortcutId, Command>> {
  return {
    ...markCommands(schema),
    ...blockCommands(schema),
    ...checklistCommands(schema),
    undo: undoCommand,
    redo: redoCommand,
    // In a caption, its text first; then the body.
    'select-all': selectDocumentContent,
    'clear-formatting': clearFormatting,
    'page-break': insertPageBreak,
    'code-block': insertCodeBlock(),
    footnote: insertFootnote(),
    'insert-table': insertTable({ rows: 3, columns: 3 }),
  };
}

/** Each key of the table's document actions bound to its command. */
export function boundKeys(schema: Schema, table: ShortcutTable): KeyCommands {
  const keys: KeyCommands = {};
  for (const [id, command] of Object.entries(shortcutCommands(schema))) {
    if (isShortcutId(id)) for (const key of table[id]) keys[key] = command;
  }
  return keys;
}
