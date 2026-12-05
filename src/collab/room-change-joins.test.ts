import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { inJoinOrder } from './room-change-joins.js';

// A paragraph with an element id, struck or inserted by a split or join whose id is stored as given:
// the schema does not check a split id, so a writer may store any value.
function block(id: string, split?: { kind: string; id: string | number }): Node {
  return documentSchema.node(
    'paragraph',
    { dataId: id, suggestionSplitKind: split?.kind ?? null, suggestionSplitId: split?.id ?? null },
    documentSchema.text(id),
  );
}

const ids = (nodes: readonly Node[]) => nodes.map((node) => node.textContent);

describe('inJoinOrder', () => {
  const gone = [block('a'), block('b'), block('c')];

  it('DOCE-COLLAB-7.2 reads the struck blocks of a join after its copy', () => {
    const come = [
      block('b', { kind: 'deletion', id: 7 }),
      block('c', { kind: 'deletion', id: 7 }),
      block('a', { kind: 'insertion', id: 7 }),
    ];
    expect(ids(inJoinOrder(gone, come))).toEqual(['a', 'b', 'c']);
  });

  it('DOCE-COLLAB-7.2 keeps the order where the struck blocks name another split', () => {
    const come = [
      block('b', { kind: 'deletion', id: 7 }),
      block('c', { kind: 'deletion', id: 7 }),
      block('a', { kind: 'insertion', id: 5 }),
    ];
    expect(ids(inJoinOrder(gone, come))).toEqual(['b', 'c', 'a']);
  });
});
