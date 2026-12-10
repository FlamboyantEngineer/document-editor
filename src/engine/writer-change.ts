// What the editor makes of a writer's local change before it commits: while suggesting, the change
// rewritten as a suggestion, or, one a suggestion cannot record, a change that records why in its
// place; without suggesting, the change as it is, unless it edits inside a block suggested for
// deletion (DOCE-SUGGESTIONS-1.8) or, from a writer who may not decide suggestions, changes another
// writer's pending suggestion (DOCE-SUGGESTIONS-1.15), which the room would refuse.

import type { Command, EditorState, Transaction } from 'prosemirror-state';
import { getAutomationActor } from './automation.js';
import { suggestedInPlace } from './delete-in-place.js';
import { editLockKey, isRefusedBy } from './edit-lock.js';
import { copiesOthersBlocks, keepOthersSuggestions } from './others-suggestion-edits.js';
import { besideOthersSuggestions } from './others-suggestion-paste.js';
import { breaksOthersFormat } from './others-suggestion-places.js';
import { isReviewOnlyChange } from './review-changes.js';
import {
  isRefusalRecord,
  keepStruckBlocks,
  markSuggestionRefused,
  refusedChange,
} from './suggestion-refusal.js';
import { suggestTransaction } from './suggestions.js';
import { createTypedAsWritten } from './typed-as-written.js';

/** How a writer's changes are made. */
interface WriterChangeOptions {
  /** Whether the writer suggests their changes. */
  readonly suggesting: boolean;
  /** Who the writer's suggestions are by. */
  readonly author: string | null;
  /** Whether the writer may both edit and decide suggestions, so change other writers' ones. */
  readonly decides: boolean;
}

/**
 * The change to commit for a writer's local change `tr` on `state`. One the edit lock refuses,
 * as typing over a selection that reaches a locked block, records that in its place, so the editor
 * tells the writer nothing changed (DOCE-EDITING-4.1).
 */
export function writerChange(
  tr: Transaction,
  state: EditorState,
  options: WriterChangeOptions,
): Transaction {
  // An automation change is direct or a suggestion as its caller chose, and a review-only change,
  // such as anchoring a comment, is never a suggestion.
  const writers = !getAutomationActor(tr) && !isReviewOnlyChange(tr);
  if (!writers) return tr;
  // The change itself first: while suggesting, one a suggestion cannot record would otherwise give
  // that reason, though the lock refuses it anyway.
  const lock = editLockKey.getState(state);
  if (lock && isRefusedBy(lock, tr)) return refusedChange(state, 'locked');
  const made = madeChange(tr, state, options);
  return lock && made !== tr && isRefusedBy(lock, made) ? refusedChange(state, 'locked') : made;
}

// The writer's change as suggest mode and the pending suggestions make it.
function madeChange(
  tr: Transaction,
  state: EditorState,
  { suggesting, author, decides }: WriterChangeOptions,
): Transaction {
  if (suggesting) {
    if (!decides && copiesOthersBlocks(tr, author)) return refusedChange(state, 'pending');
    const suggest = (change: Transaction) => suggestTransaction(change, state, { author });
    // A deletion across homes of text deletes text alone, which the suggestion strikes.
    const made = suggestedInPlace(tr, state);
    // A typing shortcut a suggestion cannot record suggests the text as it was typed instead.
    const typed = () => {
      const written = createTypedAsWritten(made, state);
      return written && suggest(written);
    };
    // A change a suggestion cannot record is not made: the editor tells the writer why instead.
    const suggested = suggest(made) ?? typed();
    if (!suggested) return markSuggestionRefused(state, made, { author });
    return !decides && breaksOthersFormat(suggested, state.doc, author)
      ? refusedChange(state, 'othersMove')
      : suggested;
  }
  const kept = keepStruckBlocks(tr, state);
  return decides
    ? besideOthersSuggestions(kept, state, author)
    : keepOthersSuggestions(kept, state, { author });
}

/**
 * Whether a command run at `state` by a writer who suggests as `author` makes its change: its dry
 * run, without dispatching. False where suggest mode would refuse the change it makes (a change
 * no suggestion records, DOCE-SUGGESTIONS-1.5) or where the suggestion it makes leaves the
 * document as it is, as a command that applies yet makes no change when run; true for a command
 * that edits nothing, as one moving the selection, or that needs the editor's view to make its
 * change, which then runs as the writer chooses (DOCE-SUGGESTIONS-1.18).
 */
export function makesSuggestion(
  command: Command,
  state: EditorState,
  options: Pick<WriterChangeOptions, 'author' | 'decides'>,
): boolean {
  let made: Transaction | null = null;
  const applies = command(state, (tr) => {
    made ??= tr;
  });
  // A command that dispatches nothing makes no change: offered as far as it applies.
  if (made === null) return applies;
  const change: Transaction = made;
  if (!change.docChanged) return true;
  const suggested = writerChange(change, state, { ...options, suggesting: true });
  return !isRefusalRecord(suggested) && !suggested.doc.eq(state.doc);
}
