import type { Mark } from 'prosemirror-model';
import {
  canChangeFormatChanges,
  type FormatChangeOptions,
  isOwnInsertion,
  rewritesOthersRightly,
} from './guard-format-changes.js';
import { mayChangeOthersSuggestions } from './guard-others.js';

// Whether another writer's suggestion mark a run gains is one the content already holds, which the
// actor may extend over it (DOCE-COLLAB-7.2): as a writer who may change others' suggestions, as
// typing in it or moving its text does, which `growsInPlace` then holds to where the suggestion
// is; or as another writer's format change taken by the actor's own suggested text.
function extendsHeld(mark: Mark, after: readonly Mark[], options: FormatChangeOptions): boolean {
  if (!options.held?.(mark)) return false;
  if (mark.type.name === 'format_change' && isOwnInsertion(after, options)) return true;
  if (!mayChangeOthersSuggestions(options.permissions)) return false;
  options.extended?.(mark);
  return true;
}

function hasAuthenticAdditions(
  before: readonly Mark[],
  after: readonly Mark[],
  options: FormatChangeOptions,
): boolean {
  const { actor } = options;
  return after.every(
    (mark) =>
      !['insertion', 'deletion', 'format_change'].includes(mark.type.name) ||
      before.some((previous) => previous.eq(mark)) ||
      // The actor's own, not a part in their name of another writer's suggestion.
      (actor !== null && mark.attrs.dataAuthor === actor && !options.othersId?.(mark)) ||
      extendsHeld(mark, after, options) ||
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
// A contributor's session as written: any value a writer stored counts, as the schema does not
// check it, so a session is compared as stored.
const hasSession = (mark: Mark): boolean => Boolean(mark.attrs.dataAiSession);
const sameSession = (a: Mark, b: Mark): boolean =>
  (a.attrs.dataAiSession || null) === (b.attrs.dataAiSession || null);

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
    return !hasSession(is) && (!suggester || is.attrs.dataAuthor === suggester);
  }
  return hasSession(was) && actor !== null && is.attrs.dataAuthor === actor && sameSession(is, was);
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
    if (!hasAuthenticAdditions(before, after, options)) return false;
    if (!rewritesOthersRightly(before, after, options)) return false;
  }
  if (options.permissions.edit) return true;
  if (!mayCredit(before, after, options.actor)) return false;
  return canChangeFormatChanges(before, after, options);
}
