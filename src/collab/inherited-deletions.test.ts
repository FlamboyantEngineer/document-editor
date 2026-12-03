// Which text a change from elsewhere brings under a deletion the reader suggested, at the level of
// the shared types (DOCE-COLLAB-4.15).
import * as Y from '@y/y';
import * as delta from 'lib0/delta';
import { describe, expect, it } from 'vitest';
import { inheritedDeletions } from './inherited-deletions.js';

const STRUCK = { 'deletion--{"dataId":"d1","dataAuthor":"grace"}': true };

// Grace's document, two texts under her deletion; another writer's change made on a copy of it.
function seeded() {
  const grace = new Y.Doc();
  const first = grace.get('first');
  const second = grace.get('second');
  first.applyDelta(delta.create().insert('one two', STRUCK).done() as never);
  second.applyDelta(delta.create().insert('three', STRUCK).done() as never);
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(grace));
  return { grace, other };
}

// The runs of text the other writer's change brings under Grace's deletion, as her editor reads
// them when it arrives.
function readOnArrival(grace: Y.Doc, other: Y.Doc, change: (doc: Y.Doc) => void) {
  const before = Y.encodeStateVector(other);
  other.transact(() => change(other));
  const runs: string[] = [];
  grace.on('afterTransaction', (transaction: Y.Transaction) => {
    for (const run of inheritedDeletions(transaction, grace.clientID))
      runs.push(run.type.toString().slice(run.from, run.to));
  });
  Y.applyUpdate(grace, Y.encodeStateAsUpdate(other, before));
  return runs;
}

describe('DOCE-COLLAB-4.15 text a change moves under a deletion, not typed inside it', () => {
  it('reads text the change deleted under the deletion and wrote again under it as moved', () => {
    const { grace, other } = seeded();
    const runs = readOnArrival(grace, other, (doc) => {
      doc.get('second').applyDelta(delta.create().delete(5).done() as never);
      doc.get('first').applyDelta(delta.create().retain(7).insert('three', STRUCK).done() as never);
    });
    expect(runs).toEqual([]);
  });

  it('still reads a letter the same change typed elsewhere under the deletion as typed', () => {
    const { grace, other } = seeded();
    const runs = readOnArrival(grace, other, (doc) => {
      doc.get('second').applyDelta(delta.create().delete(5).done() as never);
      doc
        .get('first')
        .applyDelta(
          delta
            .create()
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
