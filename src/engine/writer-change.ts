// What the editor makes of a writer's local change before it commits: while suggesting, the change
// rewritten as a suggestion, or, one a suggestion cannot record, a change that records why in its
// place; without suggesting, the change as it is, unless it edits inside a block suggested for
// deletion (DOCE-SUGGESTIONS-1.8) or, from a writer who may not decide suggestions, changes another
// writer's pending suggestion (DOCE-SUGGESTIONS-1.15), which the room would refuse.

import type { EditorState, Transaction } from 'prosemirror-state';
import { getAutomationActor } from './automation.js';
import { suggestedInPlace } from './delete-in-place.js';
import { keepOthersSuggestions } from './others-suggestion-edits.js';
import { isReviewOnlyChange } from './review-changes.js';
import { keepStruckBlocks, markSuggestionRefused } from './suggestion-refusal.js';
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

/** The change to commit for a writer's local change `tr` on `state`. */
export function writerChange(
  tr: Transaction,
  state: EditorState,
  { suggesting, author, decides }: WriterChangeOptions,
): Transaction {
  // An automation change is direct or a suggestion as its caller chose, and a review-only change,
  // such as anchoring a comment, is never a suggestion.
  const writers = !getAutomationActor(tr) && !isReviewOnlyChange(tr);
  if (!writers) return tr;
  if (suggesting) {
    const suggest = (change: Transaction) => suggestTransaction(change, state, { author });
    // A deletion across homes of text deletes text alone, which the suggestion strikes.
    const made = suggestedInPlace(tr, state);
    // A typing shortcut a suggestion cannot record suggests the text as it was typed instead.
    const typed = () => {
      const written = createTypedAsWritten(made, state);
      return written && suggest(written);
    };
    // A change a suggestion cannot record is not made: the editor tells the writer why instead.
    return suggest(made) ?? typed() ?? markSuggestionRefused(state, made, { author });
  }
  const kept = keepStruckBlocks(tr, state);
  return decides ? kept : keepOthersSuggestions(kept, state, { author });
}
