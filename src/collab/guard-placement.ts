// A move can hide an empty column or replace a section's chrome. Check the original Y
// reading as well as the visible one so neither can carry unadmitted content.
import type { Transaction } from '@y/y';
import type { Schema } from 'prosemirror-model';
import { readPhysical } from './delta.js';
import { checkReading } from './guard-check.js';
import type { GuardPermissions } from './guard-comments.js';
import { checkDocumentChange } from './guard-content.js';
import type { TakenSuggestions } from './guard-decisions.js';
import { hasElementIdFault } from './guard-element-ids.js';
import type { GuardSnapshot } from './guard-snapshots.js';
import { placementKey, planOf } from './placement-plan.js';
import { project } from './placement-read.js';

interface Writer {
  readonly permissions: GuardPermissions;
  readonly actor: string | null;
  readonly taken: TakenSuggestions;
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
  const physical = readPhysical(schema, root);
  if (!physical) return 'conflict';
  checkReading(physical);
  const previous = before.original ?? before.content;
  if (!previous) return false;
  if (hasElementIdFault(previous, physical)) return 'conflict';
  if (
    !previous.eq(physical) &&
    !checkDocumentChange({ ...writer, before: previous, after: physical })
  )
    return false;
  return !plan || project(physical, plan).complete ? true : 'conflict';
}
