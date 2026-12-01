// Random sequences of splits, joins, typing and deletions by two writers while suggesting, decided
// in random orders: whatever the order, the document ends holding each word once.

import { deleteSelection, joinBackward, joinForward, splitBlock } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import type { Command, EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../test/collab-fixtures.js';
import {
  blocksOf,
  paragraph,
  run,
  select,
  suggest,
  suggestingState,
  typing,
} from '../../test/suggesting.js';
import {
  acceptAllSuggestions,
  acceptSuggestion,
  listSuggestions,
  rejectAllSuggestions,
  rejectSuggestion,
} from './suggestion-decisions.js';

const ORIGINAL = ['a1 a2 a3 a4 ', 'b1 b2 b3 ', 'c1 c2 c3 c4 ', 'd1 d2 '];
const WRITERS = ['ada', 'grace'];

interface Word {
  readonly word: string;
  readonly from: number;
  readonly blockStart: boolean;
  readonly blockEnd: number;
}

// The words a writer sees as the document's live text: outside blocks and text suggested for
// deletion, each with where it starts, whether it starts its block, and where its block ends.
function liveWords(doc: Node): Word[] {
  const words: Word[] = [];
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return true;
    if (block.attrs.suggestionSplitKind === 'deletion') return false;
    const end = pos + block.nodeSize - 1;
    block.forEach((child, offset) => {
      if (!child.isText || child.marks.some((mark) => mark.type.name === 'deletion')) return;
      const text = child.text ?? '';
      for (const match of text.matchAll(/\S+ /g)) {
        const from = pos + 1 + offset + match.index;
        words.push({ word: match[0].trim(), from, blockStart: from === pos + 1, blockEnd: end });
      }
    });
    return false;
  });
  return words;
}

const wordsOf = (doc: Node) => doc.textContent.split(/\s+/).filter(Boolean);

interface Step {
  readonly state: EditorState;
  readonly typed?: string;
  readonly deleted?: string;
}

// One random gesture by a random writer, as Enter, Backspace, Delete, typing or deleting a word do.
function randomStep(state: EditorState, random: () => number, count: number): Step {
  const words = liveWords(state.doc);
  const word = words[Math.floor(random() * words.length)];
  if (!word) return { state };
  const writer = WRITERS[Math.floor(random() * WRITERS.length)] ?? 'ada';
  const roll = random();
  const act = (from: number, command: Command, to = from) =>
    suggest(select(state, from, to), command, writer);
  if (roll < 0.3) return { state: act(word.from, splitBlock) };
  if (roll < 0.45) return { state: word.blockStart ? act(word.from, joinBackward) : state };
  if (roll < 0.55) return { state: act(word.blockEnd, joinForward) };
  if (roll < 0.8) {
    const typed = `t${count}`;
    return { state: act(word.from, typing(`${typed} `)), typed };
  }
  const to = word.from + word.word.length + 1;
  return { state: act(word.from, deleteSelection, to), deleted: word.word };
}

// Decides every suggestion one at a time, in a random order, each accepted or rejected at random
// or as `decision` says; fails when a suggestion cannot be decided.
function decideAll(
  state: EditorState,
  random: () => number,
  decision?: 'accept' | 'reject',
): EditorState {
  let current = state;
  for (let left = listSuggestions(current.doc); left.length; left = listSuggestions(current.doc)) {
    const chosen = left[Math.floor(random() * left.length)];
    if (!chosen) break;
    const accept = decision ? decision === 'accept' : random() < 0.5;
    const next = run(current, (accept ? acceptSuggestion : rejectSuggestion)(chosen.id));
    expect(next.doc.eq(current.doc), `deciding ${chosen.id} changed nothing`).toBe(false);
    current = next;
  }
  return current;
}

// Whether no block is a suggested block any more.
const settled = (doc: Node) => blocksOf(doc).every((block) => block.startsWith('-:'));

describe('random splits, joins and decisions by two writers', () => {
  it('DOCE-SUGGESTIONS-1.4 DOCE-SUGGESTIONS-1.9 end with each word of the decided reading once', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = seededRandom(seed);
      let state = suggestingState(ORIGINAL.map(paragraph));
      const typed: string[] = [];
      const deleted = new Set<string>();
      for (let count = 0; count < 8; count += 1) {
        const step = randomStep(state, random, count);
        if (step.state.doc !== state.doc) {
          if (step.typed) typed.push(step.typed);
          if (step.deleted) deleted.add(step.deleted);
        }
        state = step.state;
      }
      const context = `seed ${seed}: ${blocksOf(state.doc).join(' | ')}`;
      const rejected = decideAll(state, random, 'reject');
      expect(blocksOf(rejected.doc), context).toEqual(ORIGINAL.map((text) => `-:${text}`));
      const accepted = decideAll(state, random, 'accept');
      expect(accepted.doc.eq(run(state, acceptAllSuggestions).doc), context).toBe(true);
      const expected = [...ORIGINAL.flatMap((text) => text.split(' ')), ...typed]
        .filter((word) => word && !deleted.has(word))
        .sort();
      expect(wordsOf(accepted.doc).sort(), context).toEqual(expected);
      expect(settled(accepted.doc), context).toBe(true);
      const mixed = decideAll(state, random);
      const words = wordsOf(mixed.doc);
      expect(new Set(words).size, context).toBe(words.length);
      expect(settled(mixed.doc), context).toBe(true);
      expect(run(state, rejectAllSuggestions).doc.eq(rejected.doc), context).toBe(true);
    }
  });
});
