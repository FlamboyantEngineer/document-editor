import type { Mark } from 'prosemirror-model';
import {
  canChangeFormatChanges,
  type FormatChangeOptions,
  rewritesOthersRightly,
} from './guard-format-changes.js';

function hasAuthenticAdditions(
  before: readonly Mark[],
  after: readonly Mark[],
  actor: string | null,
): boolean {
  return after.every(
    (mark) =>
      !['insertion', 'deletion', 'format_change'].includes(mark.type.name) ||
      before.some((previous) => previous.eq(mark)) ||
      (actor !== null && mark.attrs.dataAuthor === actor) ||
      // Another writer's format change rewritten in place, as `rewritesOthersRightly` admits it.
      (mark.type.name === 'format_change' &&
        before.some(
          (previous) =>
            previous.type === mark.type &&
            previous.attrs.dataId === mark.attrs.dataId &&
            previous.attrs.dataAuthor === mark.attrs.dataAuthor,
        )),
  );
}

const named = (marks: readonly Mark[], name: string) =>
  marks.find((mark) => mark.type.name === name);
const sessionOf = (mark: Mark): unknown => mark.attrs.dataAiSession || null;

// What accepting an insertion may do to its text's contributor: leave it, name the suggester where
// none is named, or credit generated text (a contributor naming a session) to the writer who
// accepts it, keeping its session. Anything else is an edit.
function mayCredit(before: readonly Mark[], after: readonly Mark[], actor: string | null): boolean {
  const inserted = named(before, 'insertion');
  if (!inserted || named(after, 'insertion')) return true;
  const was = named(before, 'contributor');
  const is = named(after, 'contributor');
  if (!is) return !was;
  if (was?.eq(is)) return true;
  if (!was) {
    const suggester: unknown = inserted.attrs.dataAuthor;
    return !sessionOf(is) && (!suggester || is.attrs.dataAuthor === suggester);
  }
  const session = sessionOf(was);
  return (
    Boolean(session) && actor !== null && is.attrs.dataAuthor === actor && sessionOf(is) === session
  );
}

/**
 * A proposal marker never grants permission to alter unrelated formatting alongside a decision:
 * a run's format changes and formatting change only as `canChangeFormatChanges` allows.
 */
export function canChangeGuardMarks(
  before: readonly Mark[],
  after: readonly Mark[],
  options: FormatChangeOptions,
): boolean {
  if (!options.permissions.manageProposals) {
    if (!hasAuthenticAdditions(before, after, options.actor)) return false;
    if (!rewritesOthersRightly(before, after, options)) return false;
  }
  if (options.permissions.edit) return true;
  if (!mayCredit(before, after, options.actor)) return false;
  return canChangeFormatChanges(before, after, options);
}
