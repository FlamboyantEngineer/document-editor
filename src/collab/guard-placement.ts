// A move can hide an empty column or replace a section's chrome. Check the original Y
// reading as well as the visible one so neither can carry unadmitted content.
import type { Transaction, Type } from '@y/y';
import type { Schema } from 'prosemirror-model';
import { checkReading } from './guard-check.js';
import type { GuardPermissions } from './guard-comments.js';
import { checkDocumentChange } from './guard-content.js';
import type { TakenSuggestions } from './guard-decisions.js';
import { createGuardNarrowing } from './guard-narrow.js';
import type { GuardSnapshot } from './guard-snapshots.js';
import { placementKey, planOf } from './placement-plan.js';
import { readRoomReading } from './room-reading.js';

interface Writer {
  readonly permissions: GuardPermissions;
  readonly actor: string | null;
  readonly taken: TakenSuggestions;
}

// The stored order's counts, kept from one change of a root to the next.
const narrowings = new WeakMap<Type, ReturnType<typeof createGuardNarrowing>>();

function narrowingOf(root: Type) {
  const known = narrowings.get(root);
  if (known) return known;
  const made = createGuardNarrowing();
  narrowings.set(root, made);
  return made;
}

/** Check the placement targets and permissions before judging visible changes and discussions. */
export function guardPlacement(
  before: GuardSnapshot,
  writer: Writer,
  { transaction, schema }: { transaction: Transaction; schema: Schema },
): boolean | 'conflict' {
  const root = before.scope.content;
  if (!writer.permissions.edit && [...(transaction.changed.get(root) ?? [])].some(placementKey))
    return false;
  const plan = planOf(root);
  if (!plan && !before.original) return true;
  // The room's kept reading, which shares every node the change left alone with the one before.
  const reading = readRoomReading(schema, root);
  const physical = reading?.physical;
  if (!physical) return 'conflict';
  checkReading(physical);
  const previous = before.original ?? before.content;
  if (!previous) return false;
  const placed = !plan || reading.complete ? true : 'conflict';
  if (previous === physical) return placed;
  // Kept readings share every node a change left alone, so the change is judged on the blocks it
  // touched, as the guard judges the visible change (DOCE-COLLAB-7.2).
  const change = narrowingOf(root).read(previous, physical);
  if (change.idFault) return 'conflict';
  return checkDocumentChange({ ...writer, before: change.before, after: change.after }) && placed;
}
