// The threads whose last anchor an edit took away (DOCE-COMMENTS-2.44): a thread whose text is
// deleted is unanchored and stays so, rather than being placed again by its quote on other text
// that happens to read the same. An undo that brings its text back brings its anchor back: a
// marked anchor with its marks, a placed one where its text comes back.

import type { Transaction } from 'prosemirror-state';
import { ReplaceStep } from 'prosemirror-transform';
import type { CommentState } from './comments.js';
import { isSystemChange, isUndoOrRedo } from './transaction-kind.js';

/** One stretch of an anchor, with its text and the state its thread had. */
export interface AnchorStretch {
  readonly from: number;
  readonly to: number;
  readonly text: string;
  readonly state: CommentState;
}

/** The anchors by thread, each with its stretches in reading order. */
export type AnchorStretches = ReadonlyMap<string, readonly AnchorStretch[]>;

/** An anchor an edit took away: where each stretch was, and whether it was placed. */
export interface LostAnchor {
  readonly stretches: readonly AnchorStretch[];
  readonly placed: boolean;
}

/** The anchors before and after a change: marked, and placed by their threads' targets. */
interface Anchors {
  readonly marks: AnchorStretches;
  readonly placed: AnchorStretches;
}

// Whether a change puts another document in place of the whole one, as binding to a room does: the
// anchors it loses are found again, not lost.
const replacesDocument = (tr: Transaction) =>
  tr.steps.some(
    (step, index) =>
      step instanceof ReplaceStep && step.from === 0 && step.to === tr.docs[index]?.content.size,
  );

// Where a lost stretch's text was, through a change: text typed there later goes after it.
const mapLost = (stretch: AnchorStretch, tr: Transaction): AnchorStretch => {
  const at = tr.mapping.map(stretch.from, -1);
  return { ...stretch, from: at, to: at };
};

// A lost stretch's text where an undo or redo brought text back at its place, inside one text
// block: the first time the text reads in what came back; else null.
function returned(stretch: AnchorStretch, tr: Transaction): AnchorStretch | null {
  const from = tr.mapping.map(stretch.from, -1);
  const to = tr.mapping.map(stretch.from, 1);
  const $from = tr.doc.resolve(from);
  if (from >= to || !$from.parent.isTextblock || !$from.sameParent(tr.doc.resolve(to))) return null;
  const at = tr.doc.textBetween(from, to, ' ', ' ').indexOf(stretch.text);
  if (at < 0) return null;
  return { ...stretch, from: from + at, to: from + at + stretch.text.length };
}

// A placed anchor an undo brought all its text back to; else null.
function restoredPlace(lost: LostAnchor, tr: Transaction): AnchorStretch[] | null {
  if (!lost.placed) return null;
  const back = lost.stretches.map((stretch) => returned(stretch, tr));
  return back.every((stretch) => stretch !== null) ? back : null;
}

/** The threads still lost after a change, and those an undo placed back, with their stretches. */
interface LostAnchorsUpdate {
  readonly lost: ReadonlyMap<string, LostAnchor>;
  readonly restored: Map<string, AnchorStretch[]>;
}

/**
 * The lost anchors after a change, and the placed anchors an undo brought back: a thread anchored
 * before the change and not after it is lost, unless the change is a system change or replaces the
 * whole document; one anchored again, by a mark or a place, is no longer lost.
 */
export function updateLostAnchors(
  lost: ReadonlyMap<string, LostAnchor>,
  { before, after }: { before: Anchors; after: Anchors },
  tr: Transaction,
): LostAnchorsUpdate {
  const anchored = (thread: string) => after.marks.has(thread) || after.placed.has(thread);
  const next = new Map<string, LostAnchor>();
  const restored = new Map<string, AnchorStretch[]>();
  const undo = isUndoOrRedo(tr);
  for (const [thread, anchor] of lost) {
    if (anchored(thread)) continue;
    const back = undo ? restoredPlace(anchor, tr) : null;
    if (back) restored.set(thread, back);
    else {
      next.set(thread, { ...anchor, stretches: anchor.stretches.map((each) => mapLost(each, tr)) });
    }
  }
  if (isSystemChange(tr) || replacesDocument(tr)) return { lost: next, restored };
  for (const [index, placed] of [
    [before.marks, false],
    [before.placed, true],
  ] as const) {
    for (const [thread, stretches] of index) {
      if (anchored(thread) || next.has(thread) || restored.has(thread)) continue;
      if (placed && before.marks.has(thread)) continue;
      next.set(thread, { stretches: stretches.map((each) => mapLost(each, tr)), placed });
    }
  }
  return { lost: next, restored };
}

/** The lost anchors without the threads now anchored by `placed`. */
export function withoutPlaced(
  lost: ReadonlyMap<string, LostAnchor>,
  placed: AnchorStretches,
): ReadonlyMap<string, LostAnchor> {
  if (![...placed.keys()].some((thread) => lost.has(thread))) return lost;
  return new Map([...lost].filter(([thread]) => !placed.has(thread)));
}
