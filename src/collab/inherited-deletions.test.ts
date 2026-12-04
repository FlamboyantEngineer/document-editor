// Which text a change from elsewhere brings under a deletion the reader suggested, at the level of
// the shared types (DOCE-COLLAB-4.15).
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, type Transaction } from '@y/y';
import { create as createDelta } from 'lib0/delta';
import { describe, expect, it } from 'vitest';
import { inheritedDeletions } from './inherited-deletions.js';

const STRUCK = { 'deletion--{"dataId":"d1","dataAuthor":"grace"}': true };

// Grace's document, two texts under her deletion; another writer's change made on a copy of it.
function seeded() {
  const grace = new Doc();
  const first = grace.get('first');
  const second = grace.get('second');
  first.applyDelta(createDelta().insert('one two', STRUCK).done() as never);
  second.applyDelta(createDelta().insert('three', STRUCK).done() as never);
  const other = new Doc();
  applyUpdate(other, encodeStateAsUpdate(grace));
  return { grace, other };
}

// The runs of text the other writer's change brings under Grace's deletion, as her editor reads
// them when it arrives.
function readOnArrival(grace: Doc, other: Doc, change: (doc: Doc) => void) {
  const before = encodeStateVector(other);
  other.transact(() => change(other));
  const runs: string[] = [];
  grace.on('afterTransaction', (transaction: Transaction) => {
    for (const run of inheritedDeletions(transaction, grace.clientID))
      runs.push(run.type.toString().slice(run.from, run.to));
  });
  applyUpdate(grace, encodeStateAsUpdate(other, before));
  return runs;
}

describe('DOCE-COLLAB-4.15 text a change moves under a deletion, not typed inside it', () => {
  it('reads text the change deleted under the deletion and wrote again under it as moved', () => {
    const { grace, other } = seeded();
    const runs = readOnArrival(grace, other, (doc) => {
      doc.get('second').applyDelta(createDelta().delete(5).done() as never);
      doc.get('first').applyDelta(createDelta().retain(7).insert('three', STRUCK).done() as never);
    });
    expect(runs).toEqual([]);
  });

  it('still reads a letter the same change typed elsewhere under the deletion as typed', () => {
    const { grace, other } = seeded();
    const runs = readOnArrival(grace, other, (doc) => {
      doc.get('second').applyDelta(createDelta().delete(5).done() as never);
      doc
        .get('first')
        .applyDelta(
          createDelta()
            .retain(3)
            .insert('e', STRUCK)
            .retain(4)
            .insert('three', STRUCK)
            .done() as never,
        );
    });
    expect(runs).toEqual(['e']);
  });
});
