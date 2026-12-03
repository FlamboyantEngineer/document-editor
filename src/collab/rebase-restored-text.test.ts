// A local deletion made while another writer's change and its undo wait (DOCE-COLLAB-4.13): the
// undo writes again the text the change deleted, which the writer held all along and deleted, so
// rebased after both the deletion still takes it.

import { Fragment, type Node, Slice } from 'prosemirror-model';
import { ReplaceStep, Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { rebaseSteps } from './rebase.js';

const START = readFixture({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [{ type: 'text', text: 'one two three four five' }],
        },
      ],
    },
  ],
});

function positionOf(doc: Node, value: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(value)) at = pos + node.text.indexOf(value);
    return at < 0;
  });
  if (at < 0) throw new Error(`No text ${value}.`);
  return at;
}

// Another writer replaces "three " with "THREE ", then undoes it: the room writes "three " again.
function replacedAndUndone(): ReplaceStep[] {
  const at = positionOf(START, 'three');
  const inserted = (value: string) => new Slice(Fragment.from(documentSchema.text(value)), 0, 0);
  return [
    new ReplaceStep(at, at + 6, Slice.empty),
    new ReplaceStep(at, at, inserted('THREE ')),
    new ReplaceStep(at, at, inserted('three ')),
    new ReplaceStep(at + 6, at + 12, Slice.empty),
  ];
}

describe('a deletion rebased after another writer’s change and its undo', () => {
  it('DOCE-COLLAB-4.13 deletes the text the undo wrote again, which the writer held and deleted', () => {
    const [from, to] = [positionOf(START, 'two'), positionOf(START, ' five')];
    const local = [new ReplaceStep(from, to, Slice.empty)];
    const tr = new Transform(local[0]?.apply(START).doc ?? START);
    const rebased = rebaseSteps(tr, { base: START, local, shared: replacedAndUndone() });
    expect(rebased?.lost).toBe(false);
    expect(tr.doc.textBetween(0, tr.doc.content.size)).toBe('one  five');
  });
});
