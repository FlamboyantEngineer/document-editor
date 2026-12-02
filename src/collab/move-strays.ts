// Text another writer typed into text the reader had moved, without seeing the move (DOCE-COLLAB-
// 4.9). A split, a join or a change of a block's type reaches the shared document as text deleted
// from one block and copied into another; typing that arrives later in the old place is left among
// deleted text, or inside a deleted block where nobody sees it. Only the writer of the move can tell
// typing made without seeing it from typing another writer chose to delete, since it arrives after
// the move: their client moves it to the same place in the copy, once.

import * as Y from '@y/y';
import { Fragment, type Node, type Schema } from 'prosemirror-model';
import { formatMarks, markFormat } from './delta.js';
import { addEdit, type CopyIndex, type Edits } from './move-edits.js';
import type { MoveJournal } from './move-journal.js';
import { unitById } from './move-overlap.js';
import {
  isDeletedIn,
  isInsertedIn,
  isVisible,
  parentOf,
  type SharedUnit,
  unitIdOf,
  unitsOf,
} from './shared-units.js';

/** What finding stray typing reads. */
interface StraysInput {
  readonly transaction: Y.Transaction;
  readonly journal: MoveJournal;
  readonly root: Y.Type;
  readonly schema: Schema;
  /** Whether the room had not yet taken a unit of the reader's when the change reached them. */
  readonly unconfirmed: (unit: SharedUnit) => boolean;
}

// What stands beside a unit in its block, past units the change inserted and text others deleted:
// the block's edge, a unit everyone sees, one the reader deleted, or one the reader moved, with its
// copy.
type Side =
  | { readonly kind: 'edge' | 'live' | 'dropped' }
  | { readonly kind: 'moved'; readonly copy: SharedUnit };

// Where the reader's move put a unit, following later moves of their own; null when gone.
function copyOf(journal: MoveJournal, doc: Y.Doc, unit: SharedUnit): SharedUnit | null {
  let at: SharedUnit | null = unit;
  for (let hops = 0; at && !isVisible(at) && hops < 8; hops += 1) {
    const target: string | null | undefined = journal.deleted(unitIdOf(at))?.target;
    at = target ? unitById(doc, target) : null;
  }
  return at && isVisible(at) && at !== unit ? at : null;
}

function sideOf(
  input: StraysInput,
  { units, from }: { units: readonly SharedUnit[]; from: number },
  step: 1 | -1,
): Side {
  for (let index = from + step; index >= 0 && index < units.length; index += step) {
    const unit = units[index] as SharedUnit;
    if (isInsertedIn(input.transaction, unit)) continue;
    // Text the change itself deleted, or that everyone sees, was where it was typed.
    if (isVisible(unit) || isDeletedIn(input.transaction, unit)) return { kind: 'live' };
    if (!input.journal.deleted(unitIdOf(unit))) continue;
    const copy = unseenCopy(input, unit);
    return copy ? { kind: 'moved', copy } : { kind: 'dropped' };
  }
  return { kind: 'edge' };
}

// The copy of a unit the reader moved by a change the room had not taken when this change reached
// them; null when the room had it first, as the writer of this change then saw the move or carries
// their own change over to it.
function unseenCopy(input: StraysInput, unit: SharedUnit): SharedUnit | null {
  const doc = input.root.doc as Y.Doc;
  const target = input.journal.deleted(unitIdOf(unit))?.target;
  const first = target ? unitById(doc, target) : null;
  return first && input.unconfirmed(first) ? copyOf(input.journal, doc, unit) : null;
}

// The format in effect at an item of a block, counting format items the reader's move deleted
// with the block and those the change inserted, as they stood for the writer who typed there.
function formatAt(input: StraysInput, item: Y.Item): Record<string, unknown> {
  const format: Record<string, unknown> = {};
  const parent = parentOf(item);
  for (let at = parent?._start ?? null; at && at !== item; at = at.right) {
    const content = at.content;
    if (!(content instanceof Y.ContentFormat)) continue;
    const unit = { item: at, offset: 0 };
    const stood = isVisible(unit) || isInsertedIn(input.transaction, unit);
    if (!stood && !input.journal.formatGone(unitIdOf(unit))) continue;
    if (content.value === null) delete format[content.key];
    else format[content.key] = content.value;
  }
  return format;
}

// An inline node a type holds, read from its items whether or not its deleted block took them.
function typeNode(input: StraysInput, type: Y.Type): Node | null {
  const nodeType = input.schema.nodes[String(type.name)];
  if (!nodeType) return null;
  const attrs: Record<string, unknown> = {};
  for (const [key, item] of type._map as Map<string, Y.Item>) {
    const values = item.content.getContent();
    attrs[key] = values[values.length - 1];
  }
  const children = unitsOf(type)
    .filter((unit) => isVisible(unit) || isInsertedIn(input.transaction, unit))
    .flatMap((unit) => unitNode(input, unit) ?? []);
  try {
    return nodeType.create(attrs, Fragment.from(children));
  } catch {
    return null;
  }
}

function unitNode(input: StraysInput, unit: SharedUnit): Node | null {
  const marks = formatMarks(input.schema, formatAt(input, unit.item));
  const { content } = unit.item;
  if (content instanceof Y.ContentString)
    return input.schema.text(content.str.charAt(unit.offset), marks);
  if (content instanceof Y.ContentType) return typeNode(input, content.type)?.mark(marks) ?? null;
  return null;
}

// The stray units of one block: inserted by the change beside text the reader moved, with the
// copy they go after, or before when they stand at the start of the moved text.
function straysIn(input: StraysInput, type: Y.Type) {
  const units = unitsOf(type);
  const strays: { unit: SharedUnit; copy: SharedUnit; after: boolean }[] = [];
  const blockGone = !!type._item?.deleted;
  units.forEach((unit, index) => {
    if (!isInsertedIn(input.transaction, unit) || (!blockGone && !isVisible(unit))) return;
    const left = sideOf(input, { units, from: index }, -1);
    const right = sideOf(input, { units, from: index }, 1);
    // Typing inside text the reader deleted rather than moved goes with it.
    if (left.kind === 'dropped' && right.kind === 'dropped') return;
    if (left.kind === 'moved' && (blockGone || right.kind !== 'live'))
      strays.push({ unit, copy: left.copy, after: true });
    else if (right.kind === 'moved' && (blockGone || left.kind !== 'live'))
      strays.push({ unit, copy: right.copy, after: false });
  });
  return strays;
}

// The textblocks the change inserted units into.
function blocksTyped(input: StraysInput): Set<Y.Type> {
  const blocks = new Set<Y.Type>();
  Y.iterateStructsByIdSet(input.transaction, input.transaction.insertSet, (struct) => {
    if (!(struct instanceof Y.Item) || !struct.countable || struct.parentSub !== null) return;
    if (struct.content instanceof Y.ContentFormat) return;
    const parent = parentOf(struct);
    if (parent && input.schema.nodes[String(parent.name)]?.inlineContent) blocks.add(parent);
  });
  return blocks;
}

// The textblocks the change inserted format items into.
function blocksFormatted(input: StraysInput): Set<Y.Type> {
  const blocks = new Set<Y.Type>();
  Y.iterateStructsByIdSet(input.transaction, input.transaction.insertSet, (struct) => {
    if (!(struct instanceof Y.Item) || !(struct.content instanceof Y.ContentFormat)) return;
    const parent = parentOf(struct);
    if (parent && input.schema.nodes[String(parent.name)]?.inlineContent) blocks.add(parent);
  });
  return blocks;
}

// The change's formatting of a unit the reader had moved, made again on its copy for the keys
// the change's format items open there.
function formatCopy(
  input: StraysInput,
  { unit, open }: { unit: SharedUnit; open: ReadonlySet<string> },
  { at, edits }: { at: CopyIndex; edits: Edits },
): void {
  const copy = unseenCopy(input, unit);
  const type = copy && parentOf(copy.item);
  if (!copy || !type) return;
  const format = formatAt(input, unit.item);
  const has = markFormat(at.nodeOf(type, copy)?.marks ?? []) ?? {};
  const change: Record<string, unknown> = {};
  for (const key of open) {
    if (JSON.stringify(has[key] ?? null) !== JSON.stringify(format[key] ?? null))
      change[key] = format[key] ?? null;
  }
  if (Object.keys(change).length > 0)
    addEdit(edits, type, { kind: 'format', at: at.indexOf(type, copy), format: change });
}

// The change's formatting of text the reader had moved, made again on the copy: each key its
// format items open, at each moved unit until the next format item of that key.
function formatMoved(
  input: StraysInput,
  block: Y.Type,
  out: { at: CopyIndex; edits: Edits },
): void {
  const open = new Set<string>();
  for (let item = block._start; item !== null; item = item.right) {
    const { content } = item;
    if (content instanceof Y.ContentFormat) {
      if (!isInsertedIn(input.transaction, { item, offset: 0 })) continue;
      if (open.has(content.key)) open.delete(content.key);
      else open.add(content.key);
    } else if (item.countable && item.deleted && open.size > 0) {
      for (let offset = 0; offset < item.length; offset += 1)
        formatCopy(input, { unit: { item, offset }, open }, out);
    }
  }
}

/**
 * Moves typing that arrived in text the reader had moved to the same place in their copy, and
 * formats the copy as the change formatted the text.
 */
export function placeStrays(input: StraysInput, at: CopyIndex, edits: Edits): void {
  for (const block of blocksFormatted(input)) formatMoved(input, block, { at, edits });
  for (const block of blocksTyped(input)) {
    for (const { unit, copy, after } of straysIn(input, block)) {
      const node = isVisible(unit) ? at.nodeOf(block, unit) : unitNode(input, unit);
      const target = parentOf(copy.item);
      if (!node || !target) continue;
      addEdit(edits, target, {
        kind: 'insert',
        at: at.indexOf(target, copy) + (after ? 1 : 0),
        nodes: [node],
      });
      if (isVisible(unit)) addEdit(edits, block, { kind: 'delete', at: at.indexOf(block, unit) });
    }
  }
}
