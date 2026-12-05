// The guard's reading of a run's format changes (DOCE-SUGGESTIONS-4.6): one writer's suggested
// formatting stands beside or over another's, never in its place. A change of a run's formatting
// must be the actor's own format change, newest for each type it changes and recording what was
// there, or a decision the actor may make restoring what the newest change of a type recorded.
// Another writer's format change is rewritten only as a decision leaves it: what the change under
// it recorded, when that one goes.

import type { Mark } from 'prosemirror-model';
import {
  chainOf,
  changedTypesOf,
  formatChangesOf,
  formattingMarkOf,
  formattingOf,
  overOf,
  recordedMarkOf,
  sameRecorded,
} from '../engine/format-change-marks.js';
import { requireDefined } from '../utils/value-guards.js';
import type { GuardPermissions } from './guard-comments.js';

/** Who changes a run, and what they may do. */
export interface FormatChangeOptions {
  readonly actor: string | null;
  readonly permissions: GuardPermissions;
  /** Whether the content before the change holds this suggestion mark (`holdsSuggestionMark`). */
  readonly held?: ((mark: Mark) => boolean) | undefined;
  /** Whether the content before the change holds this mark's suggestion under another writer. */
  readonly othersId?: ((mark: Mark) => boolean) | undefined;
  /** Told of each held mark of another writer's suggestion the change extends to inserted text. */
  readonly extended?: ((mark: Mark) => void) | undefined;
}

interface Run {
  readonly before: readonly Mark[];
  readonly after: readonly Mark[];
}

const idOf = (record: Mark) => String(record.attrs.dataId);
const withId = (marks: readonly Mark[], id: string) =>
  formatChangesOf(marks).find((record) => idOf(record) === id);
const claims = (marks: readonly Mark[], record: Mark | undefined, type: string) =>
  Boolean(record && changedTypesOf(record, marks).has(type));
const newest = (marks: readonly Mark[], type: string) => chainOf(marks, type).at(-1);

/** Whether the actor may propose or extend a format change: their own, or any for a manager. */
const mayPropose = (record: Mark, options: FormatChangeOptions) =>
  options.permissions.suggest &&
  (options.permissions.manageProposals === true || record.attrs.dataAuthor === options.actor);

/** Whether the actor may take a format change back: by deciding, or as its writer. */
const mayWithdrawFormat = (record: Mark, options: FormatChangeOptions) =>
  options.permissions.decide ||
  (options.permissions.suggest && record.attrs.dataAuthor === options.actor);

// Whether a format change's new recording of a type is what the change under it recorded, which
// no longer changes the type, as rejecting that one leaves it.
function isRelinked(
  record: Mark,
  { type, run }: { type: string; run: Run },
  options: FormatChangeOptions,
): boolean {
  const was = withId(run.before, idOf(record));
  if (!was) return false;
  const chain = chainOf(run.before, type);
  const under = chain[chain.indexOf(was) - 1];
  return Boolean(
    under &&
    !claims(run.after, withId(run.after, idOf(under)), type) &&
    sameRecorded(recordedMarkOf(record, type), recordedMarkOf(under, type)) &&
    mayWithdrawFormat(under, options),
  );
}

// Whether marks carry the actor's own pending insertion, which they may suggest.
export const isOwnInsertion = (marks: readonly Mark[], options: FormatChangeOptions) =>
  options.permissions.suggest &&
  options.actor !== null &&
  marks.some((mark) => mark.type.name === 'insertion' && mark.attrs.dataAuthor === options.actor);

// Whether a run is the actor's own suggested text, new or already theirs: its formatting is theirs
// to set, as typing next to formatted text or formatting it later sets it, since rejecting the
// insertion takes the text away with it (DOCE-SUGGESTIONS-4.6).
const isOwnText = (run: Run, options: FormatChangeOptions) =>
  isOwnInsertion(run.after, options) &&
  (run.before.length === 0 || isOwnInsertion(run.before, options));

// Whether a format change after the change records each type it changes as it may: as it did,
// as a decision relinks it, or, for a type the actor's own change takes on, newest and as the run
// held it.
function isRecordedRightly(record: Mark, run: Run, options: FormatChangeOptions): boolean {
  const was = withId(run.before, idOf(record));
  if (was?.eq(record)) return true;
  // The actor's own suggested text may carry another writer's format change the content holds, as
  // text typed inside or right after the formatting it suggests takes it.
  if (!was && isOwnText(run, options) && options.held?.(record)) return true;
  if (!was && !mayPropose(record, options)) return false;
  if (
    was &&
    (was.attrs.dataAuthor !== record.attrs.dataAuthor ||
      was.attrs.commentId !== record.attrs.commentId)
  )
    return false;
  if (
    !mayPropose(record, options) &&
    overOf(record).some((id) => !overOf(requireDefined(was, 'was')).includes(id))
  )
    return false;
  return [...changedTypesOf(record, run.after)].every((type) => {
    if (claims(run.before, was, type))
      return (
        sameRecorded(
          recordedMarkOf(record, type),
          recordedMarkOf(requireDefined(was, 'was'), type),
        ) || isRelinked(record, { type, run }, options)
      );
    return (
      mayPropose(record, options) &&
      newest(run.after, type) === record &&
      sameRecorded(recordedMarkOf(record, type), formattingMarkOf(run.before, type))
    );
  });
}

// Whether another writer's format change lost a type only as a decision the actor may make.
function dropsRightly(record: Mark, run: Run, options: FormatChangeOptions): boolean {
  const now = withId(run.after, idOf(record));
  if (!now || now.eq(record) || mayPropose(record, options)) return true;
  return (
    options.permissions.decide ||
    [...changedTypesOf(record, run.before)].every((type) => claims(run.after, now, type))
  );
}

// Whether the format changes of each type on a run stand one over another in a single order.
function isOrdered(marks: readonly Mark[]): boolean {
  const types = new Set(
    formatChangesOf(marks).flatMap((record) => [...changedTypesOf(record, marks)]),
  );
  return [...types].every((type) => {
    const chain = chainOf(marks, type);
    return chain.every((record, at) =>
      chain.slice(0, at).every((under) => overOf(record).includes(idOf(under))),
    );
  });
}

// Whether a type's formatting change on a run is the actor's own newest format change of it, or
// restores what the newest one before recorded, which no longer changes it, as the actor may, or
// is set on the actor's own suggested text.
function isAccounted(type: string, run: Run, options: FormatChangeOptions): boolean {
  if (sameRecorded(formattingMarkOf(run.before, type), formattingMarkOf(run.after, type)))
    return true;
  if (isOwnText(run, options)) return true;
  const top = newest(run.after, type);
  if (top && mayPropose(top, options)) return true;
  const was = newest(run.before, type);
  return Boolean(
    was &&
    !claims(run.after, withId(run.after, idOf(was)), type) &&
    sameRecorded(formattingMarkOf(run.after, type), recordedMarkOf(was, type)) &&
    mayWithdrawFormat(was, options) &&
    (!top ||
      overOf(top).includes(idOf(was)) ||
      !claims(run.before, withId(run.before, idOf(top)), type)),
  );
}

/**
 * Whether another writer's format changes a change rewrites in place are rewritten only as a
 * decision the actor may make leaves them, as the guard asks of every writer, editors included.
 */
export function rewritesOthersRightly(
  before: readonly Mark[],
  after: readonly Mark[],
  options: FormatChangeOptions,
): boolean {
  const run = { before, after };
  return formatChangesOf(after).every((record) => {
    const was = withId(before, idOf(record));
    if (!was || was.eq(record) || record.attrs.dataAuthor === options.actor) return true;
    return isRecordedRightly(record, run, options) && dropsRightly(was, run, options);
  });
}

/** Whether a change of a run's format changes and formatting keeps to the module's rules. */
export function canChangeFormatChanges(
  before: readonly Mark[],
  after: readonly Mark[],
  options: FormatChangeOptions,
): boolean {
  const run = { before, after };
  if (!formatChangesOf(after).every((record) => isRecordedRightly(record, run, options)))
    return false;
  if (!formatChangesOf(before).every((record) => dropsRightly(record, run, options))) return false;
  if (!isOrdered(after) && isOrdered(before)) return false;
  const types = new Set([...formattingOf(before), ...formattingOf(after)].map((mark) => mark.type));
  return [...types].every((type) => isAccounted(type, run, options));
}
