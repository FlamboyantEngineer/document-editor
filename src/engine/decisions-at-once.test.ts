// Two readers decide one suggested split or join at the same moment, each before the other's
// decision reaches them, through a shared room (DOCE-SUGGESTIONS-2.10).

import { joinBackward, splitBlock } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import type { Command } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { editingRoom, runOn } from '../../test/editing-room-fixtures.js';
import { expectPresent } from '../../test/narrowing.js';
import {
  blocksOf,
  paragraph,
  positionOf,
  select,
  suggest,
  suggestingState,
} from '../../test/suggesting.js';
import { acceptSuggestion, listSuggestions, rejectSuggestion } from './suggestion-decisions.js';

type Decide = (id: string) => Command;

const FIRST = 'The system shall report each fault within one second.';
const SECOND = 'The operator acknowledges each alarm.';
const ACCEPTED_SPLIT = [
  '-:The system shall report each fault ',
  '-:within one second.',
  `-:${SECOND}`,
];
const REJECTED_SPLIT = [`-:${FIRST}`, `-:${SECOND}`];
const JOINED = [`-:${FIRST}${SECOND}`];

// Grace's pending split before "within", or her join of the second paragraph into the first.
function pending(kind: 'split' | 'join'): Node {
  const state = suggestingState([paragraph(FIRST), paragraph(SECOND)]);
  const at = positionOf(state.doc, kind === 'split' ? 'within' : 'The operator');
  return suggest(select(state, at), kind === 'split' ? splitBlock : joinBackward, 'grace').doc;
}

// Two readers decide before either decision reaches the other; `leaves` names a reader whose
// editor closes before the other's decision reaches it.
function decideAtOnce(
  kind: 'split' | 'join',
  decisions: readonly [Decide, Decide],
  leaves: 0 | 1 | null = null,
) {
  const start = pending(kind);
  const id = listSuggestions(start)[0]?.id ?? '';
  const room = editingRoom(start, ['ada', 'lin']);
  room.readers.forEach((reader, index) => runOn(reader, expectPresent(decisions[index])(id)));
  const gone = leaves === null ? null : room.readers[leaves];
  if (gone) room.leave(gone);
  room.settle();
  const shared = room.shared();
  const open = room.readers.filter((reader) => reader !== gone);
  return {
    blocks: shared ? blocksOf(shared) : [],
    same: open.every((r) => shared && r.state.doc.eq(shared)),
  };
}

describe('a suggested split decided twice at once', () => {
  it.each([
    ['accepts', [acceptSuggestion, rejectSuggestion]],
    ['rejects', [rejectSuggestion, acceptSuggestion]],
  ] as const)(
    'DOCE-SUGGESTIONS-2.10 DOCE-COLLAB-4.11 leaves the paragraph whole for everyone when the first reader %s and the other decides the other way',
    (_name, decisions) => {
      expect(decideAtOnce('split', decisions)).toEqual({ blocks: REJECTED_SPLIT, same: true });
    },
  );

  it.each([
    ['accepting', 0],
    ['rejecting', 1],
  ] as const)(
    'DOCE-SUGGESTIONS-2.10 leaves the paragraph whole when the %s reader closes before the other decision reaches it',
    (_name, leaves) => {
      const decided = decideAtOnce('split', [acceptSuggestion, rejectSuggestion], leaves);
      expect(decided).toEqual({ blocks: REJECTED_SPLIT, same: true });
    },
  );

  it('DOCE-SUGGESTIONS-2.10 leaves the same decision made twice as it is', () => {
    expect(decideAtOnce('split', [acceptSuggestion, acceptSuggestion]).blocks).toEqual(
      ACCEPTED_SPLIT,
    );
    expect(decideAtOnce('split', [rejectSuggestion, rejectSuggestion]).blocks).toEqual(
      REJECTED_SPLIT,
    );
  });
});

describe('a suggested join decided twice at once', () => {
  it('DOCE-SUGGESTIONS-2.10 DOCE-COLLAB-4.9 keeps the joined text once when two readers accept it', () => {
    expect(decideAtOnce('join', [acceptSuggestion, acceptSuggestion])).toEqual({
      blocks: JOINED,
      same: true,
    });
  });

  it('DOCE-SUGGESTIONS-2.10 keeps the joined text once when one accepting reader closes first', () => {
    expect(decideAtOnce('join', [acceptSuggestion, acceptSuggestion], 0)).toEqual({
      blocks: JOINED,
      same: true,
    });
  });

  it.each([
    ['accepts', [acceptSuggestion, rejectSuggestion]],
    ['rejects', [rejectSuggestion, acceptSuggestion]],
  ] as const)(
    'DOCE-SUGGESTIONS-2.10 DOCE-COLLAB-4.11 leaves the paragraphs joined when the first reader %s and the other decides the other way',
    (_name, decisions) => {
      expect(decideAtOnce('join', decisions)).toEqual({ blocks: JOINED, same: true });
    },
  );
});
