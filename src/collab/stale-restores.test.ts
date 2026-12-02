// Restore markers a writer's change wrote inside a run another writer removed at the same moment
// (DOCE-COLLAB-4.14), read from two shared texts that exchange their changes in either order.
import * as Y from '@y/y';
import * as delta from 'lib0/delta';
import { describe, expect, it } from 'vitest';
import { repairRestores, staleRestores } from './stale-restores.js';

type Ops = (change: delta.DeltaBuilderAny) => void;

const BOLD = { bold: true };

// A shared text holding "each fault", bolded, in a sentence, on two peers.
function peers() {
  const seed = new Y.Doc();
  seed
    .get('text')
    .applyDelta(
      delta
        .create()
        .insert('Report ')
        .insert('each fault', BOLD)
        .insert(' within.')
        .done() as never,
    );
  return [1, 2].map((client) => {
    const doc = new Y.Doc();
    doc.clientID = client;
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(seed));
    return doc;
  }) as [Y.Doc, Y.Doc];
}

const change = (doc: Y.Doc, ops: Ops) => {
  const built = delta.create() as delta.DeltaBuilderAny;
  ops(built);
  doc.get('text').applyDelta(built.done() as never);
};

// The text with each bold run in brackets.
function read(doc: Y.Doc): string {
  let text = '';
  for (let op = doc.get('text').toDelta().children.start; op !== null; op = op.next) {
    const insert = (op as { insert?: unknown }).insert;
    const format = (op as { format?: Record<string, unknown> | null }).format;
    if (typeof insert === 'string') text += format?.bold ? `[${insert}]` : insert;
  }
  return text;
}

// Sends `from`'s changes to `to`, repairing there what they left stale, as an editor does, and
// sends any repair back.
function deliver(from: Y.Doc, to: Y.Doc): void {
  const repair = (transaction: Y.Transaction) => {
    const found = staleRestores(transaction);
    if (found.length > 0) to.transact(() => repairRestores(found));
  };
  to.on('afterTransaction', repair);
  Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));
  to.off('afterTransaction', repair);
  Y.applyUpdate(from, Y.encodeStateAsUpdate(to, Y.encodeStateVector(from)));
}

// "Report " is 7 units: "each fault" runs from 7 to 17.
const pastePlain: Ops = (ops) => ops.retain(9).insert('XY', { bold: null });
const unboldAll: Ops = (ops) => ops.retain(7).retain(10, { bold: null });
const unboldEa: Ops = (ops) => ops.retain(7).retain(2, { bold: null });

describe('stale restores', () => {
  for (const first of ['paste', 'removal'] as const) {
    it(`DOCE-COLLAB-4.14 takes the run off the rest of the text when the ${first} arrives first`, () => {
      const [ada, linus] = peers();
      change(ada, pastePlain);
      change(linus, unboldAll);
      if (first === 'paste') deliver(ada, linus);
      else deliver(linus, ada);
      expect(read(ada)).toBe('Report eaXYch fault within.');
      expect(read(linus)).toBe(read(ada));
    });
  }

  it('DOCE-COLLAB-4.14 keeps the rest of the run where the removal took part of it after the paste', () => {
    const [ada, linus] = peers();
    change(ada, pastePlain);
    deliver(ada, linus);
    change(linus, (ops) => ops.retain(7).retain(2, { bold: null }));
    deliver(linus, ada);
    expect(read(ada)).toBe('Report eaXY[ch fault] within.');
  });

  it('DOCE-COLLAB-4.14 keeps the rest of the run where another writer took part of it at once', () => {
    const [ada, linus] = peers();
    change(ada, pastePlain);
    change(linus, unboldEa);
    deliver(ada, linus);
    expect(read(ada)).toBe('Report eaXY[ch fault] within.');
    expect(read(linus)).toBe(read(ada));
  });

  it('DOCE-COLLAB-4.14 takes the run off where a part-removal raced the removal of the whole', () => {
    const [ada, linus] = peers();
    change(ada, (ops) => ops.retain(9).retain(2, { bold: null }));
    change(linus, unboldAll);
    deliver(ada, linus);
    expect(read(ada)).toBe('Report each fault within.');
    expect(read(linus)).toBe(read(ada));
  });

  it('DOCE-COLLAB-4.14 finds nothing stale in content inserted with its own formatting', () => {
    const doc = new Y.Doc();
    const found: number[] = [];
    doc.on('afterTransaction', (transaction: Y.Transaction) => {
      found.push(staleRestores(transaction).length);
    });
    change(doc, (ops) => ops.insert('New ', BOLD).insert('old ').insert('bold', BOLD));
    change(doc, (ops) => ops.retain(2).insert('w', { bold: null }));
    expect(found).toEqual([0, 0]);
    expect(read(doc)).toBe('[Ne]w[w ]old [bold]');
  });
});
