import type { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { readDocumentFile, type StoredNode, type TemplateFile } from '../model/index.js';
import { combineLocks, createEditLock, isEditRangeLocked } from './edit-lock.js';
import { createTemplateSectionLock } from './template-sync.js';

type Lock = (doc: Node, pos: number) => boolean;

// A small seeded generator, so every run draws the same documents and ranges.
function generator(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const below = (count: number) => Math.floor(next() * count);
  // One of `values` at random, which may itself be null.
  const pick = <T>(values: readonly T[]): T => {
    const index = below(values.length);
    for (const [at, value] of values.entries()) if (at === index) return value;
    throw new RangeError('Nothing to pick from.');
  };
  return { below, pick };
}

const TEMPLATE: TemplateFile = {
  formatVersion: 1,
  id: 'ranges',
  sections: [
    { name: 'cover', editable: false },
    { name: 'body' },
    { name: 'annex', editable: true },
  ],
};

const WORDS = ['Open', 'Fixed', 'x', 'Also open', 'Fixed too', 'Plain words'];

function randomDocument(random: ReturnType<typeof generator>): Node {
  const text = () => ({ type: 'text', text: random.pick(WORDS) });
  const paragraph = (): StoredNode => ({ type: 'paragraph', content: [text()] });
  const block = (): StoredNode =>
    random.pick([
      paragraph,
      (): StoredNode => ({ type: 'heading', attrs: { level: 2 }, content: [text()] }),
      (): StoredNode => ({
        type: 'bulletList',
        content: [{ type: 'listItem', content: [paragraph()] }],
      }),
      (): StoredNode => ({ type: 'blockquote', content: [paragraph(), paragraph()] }),
    ])();
  const sections = Array.from({ length: 1 + random.below(5) }, () => ({
    name: random.pick([null, 'cover', 'body', 'annex', 'other']),
    ...random.pick([{}, { editable: false }, { editable: true }]),
    content: Array.from({ length: 1 + random.below(4) }, block),
  }));
  return readDocumentFile({ formatVersion: 1, sections }, documentSchema).doc;
}

// The lock's answer for a range as the edit lock gave it before it learned to answer a run at once:
// every position of the range, and the end of a text block it reaches.
function perPosition(doc: Node, range: { from: number; to: number }, isLocked: Lock) {
  const { from, to } = range;
  for (let pos = from; pos < Math.max(from + 1, to); pos += 1) {
    if (isLocked(doc, pos)) return true;
  }
  return from < to && doc.nodeAt(to - 1)?.isTextblock === true && isLocked(doc, to);
}

// A host's lock of single characters: each "x".
const lockedLetter: Lock = (doc, pos) => {
  const $pos = doc.resolve(pos);
  return $pos.parent.isTextblock && $pos.nodeAfter?.text?.startsWith('x') === true;
};

// A host's lock of whole blocks: those whose text starts with "Fixed".
const lockedBlock: Lock = (doc, pos) => {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).isTextblock) return $pos.node(depth).textContent.startsWith('Fixed');
  }
  return false;
};

describe('edit lock over a range', () => {
  const sections = createTemplateSectionLock(() => TEMPLATE);
  const locks = new Map<string, Lock>([
    ['sections', sections],
    ['sections and letters', combineLocks(sections, lockedLetter)],
    ['blocks and sections', combineLocks(lockedBlock, sections)],
    ['letters', lockedLetter],
  ]);

  it.each([...locks.keys()])(
    'DOCE-EDITING-4.1 DOCE-EDITING-4.2 answers a range as asking each of its positions would, for %s',
    (name) => {
      const isLocked = expectPresent(locks.get(name));
      const random = generator(name.length * 7919);
      let locked = 0;
      let open = 0;
      for (let round = 0; round < 150; round += 1) {
        const doc = randomDocument(random);
        const state = EditorState.create({ doc, plugins: [createEditLock({ isLocked })] });
        const size = doc.content.size;
        for (let draw = 0; draw < 40; draw += 1) {
          const from = random.below(size + 1);
          const to = random.pick([from, from + 1, from + random.below(size - from + 1)]);
          const range = { from, to: Math.min(to, size) };
          const expected = perPosition(doc, range, isLocked);
          expect(isEditRangeLocked(state, range), JSON.stringify({ round, range })).toBe(expected);
          if (expected) locked += 1;
          else open += 1;
        }
      }
      // The draws reach both answers.
      expect(locked).toBeGreaterThan(100);
      expect(open).toBeGreaterThan(100);
    },
  );
});
