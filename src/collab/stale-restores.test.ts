// Restore markers a writer's change wrote inside a run another writer removed at the same moment
// (DOCE-COLLAB-4.14), read from two shared texts that exchange their changes in either order.
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, type Transaction } from '@y/y';
import { create as createDelta, type DeltaBuilderAny } from 'lib0/delta';
import { describe, expect, it } from 'vitest';
import { isString } from '../utils/value-guards.js';
import { repairRestores, staleRestores } from './stale-restores.js';

type Ops = (change: DeltaBuilderAny) => void;

const BOLD = { bold: true };

// A shared text holding "each fault", bolded, in a sentence, on two peers.
function peers() {
  const seed = new Doc();
  seed
    .get('text')
    .applyDelta(
      createDelta().insert('Report ').insert('each fault', BOLD).insert(' within.').done() as never,
    );
  return [1, 2].map((client) => {
    const doc = new Doc();
    doc.clientID = client;
    applyUpdate(doc, encodeStateAsUpdate(seed));
    return doc;
  }) as [Doc, Doc];
}

const change = (doc: Doc, ops: Ops) => {
  const built = createDelta() as DeltaBuilderAny;
  ops(built);
  doc.get('text').applyDelta(built.done() as never);
};

// The text with each bold run in brackets.
function read(doc: Doc): string {
  let text = '';
  for (let op = doc.get('text').toDelta().children.start; op !== null; op = op.next) {
    const insert = (op as { insert?: unknown }).insert;
    const format = (op as { format?: Record<string, unknown> | null }).format;
    if (isString(insert)) text += format?.bold ? `[${insert}]` : insert;
  }
  return text;
}

const REMOTE = Symbol('remote');

// Each run of the text that carries a link, with the link's address.
function links(doc: Doc): string[] {
  const runs: string[] = [];
  for (let op = doc.get('text').toDelta().children.start; op !== null; op = op.next) {
    const insert = (op as { insert?: unknown }).insert;
    const link = (op as { format?: { link?: { href: string } } | null }).format?.link;
    if (isString(insert) && link) runs.push(`${insert} ${link.href}`);
  }
  return runs;
}

// Sends `from`'s changes to `to`, then `to`'s back, each peer repairing what a change it receives
// left stale, as an editor does, twice over so that a repair reaches the other peer.
function deliver(from: Doc, to: Doc): void {
  const repairs = [from, to].map((doc) => {
    const repair = (transaction: Transaction) => {
      const found = transaction.origin === REMOTE ? staleRestores(transaction) : [];
      if (found.length > 0) doc.transact(() => repairRestores(found));
    };
    doc.on('afterTransaction', repair);
    return () => doc.off('afterTransaction', repair);
  });
  const send = (a: Doc, b: Doc) =>
    applyUpdate(b, encodeStateAsUpdate(a, encodeStateVector(b)), REMOTE);
  // A repair one peer makes on receiving reaches the other on the next round.
  for (let round = 0; round < 2; round += 1) {
    send(from, to);
    send(to, from);
  }
  for (const stop of repairs) stop();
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

  for (const sent of ['each on its own', 'together'] as const) {
    it(`DOCE-COLLAB-4.14 keeps a writer's second format change apart from the first, sent ${sent}`, () => {
      const [ada, linus] = peers();
      const found: number[] = [];
      linus.on('afterTransaction', (transaction: Transaction) => {
        found.push(staleRestores(transaction).length);
      });
      // "Report " then "each" (7 to 11), " " and "fault" (12 to 17).
      change(ada, (ops) => ops.retain(7).retain(4, { link: { href: 'a' } }));
      if (sent === 'each on its own') deliver(ada, linus);
      change(ada, (ops) => ops.retain(12).retain(5, { link: { href: 'b' } }));
      deliver(ada, linus);
      expect(found.every((count) => count === 0)).toBe(true);
      expect(links(linus)).toEqual(['each a', 'fault b']);
      expect(links(ada)).toEqual(links(linus));
    });
  }

  it('DOCE-COLLAB-4.14 takes a run off a format change inside it when the removal arrives after it', () => {
    const [ada, linus] = peers();
    change(ada, (ops) => ops.retain(9).retain(2, { link: { href: 'b' } }));
    change(linus, unboldAll);
    deliver(ada, linus);
    expect(read(ada)).toBe('Report each fault within.');
    expect(read(linus)).toBe(read(ada));
  });

  it('DOCE-COLLAB-4.14 finds nothing stale in content inserted with its own formatting', () => {
    const doc = new Doc();
    const found: number[] = [];
    doc.on('afterTransaction', (transaction: Transaction) => {
      found.push(staleRestores(transaction).length);
    });
    change(doc, (ops) => ops.insert('New ', BOLD).insert('old ').insert('bold', BOLD));
    change(doc, (ops) => ops.retain(2).insert('w', { bold: null }));
    expect(found).toEqual([0, 0]);
    expect(read(doc)).toBe('[Ne]w[w ]old [bold]');
  });

  it("DOCE-COLLAB-4.14 keeps a writer's run where they delete the text around it", () => {
    const [ada, linus] = peers();
    // A link set piece by piece on "ea", "ch" and " f", as an editor writes text whose marks differ,
    // then the pieces around "ch" deleted: the markers between them go with the deleted text.
    const LINK = { link: { href: 'a' } };
    change(ada, (ops) =>
      ops
        .retain(7)
        .retain(2, LINK)
        .retain(2, { ...LINK, bold: { strong: true } })
        .retain(2, LINK),
    );
    deliver(ada, linus);
    change(ada, (ops) => ops.retain(7).delete(2).retain(2).delete(2));
    deliver(ada, linus);
    expect(links(ada)).toEqual(['ch a']);
    expect(links(linus)).toEqual(links(ada));
  });
});
