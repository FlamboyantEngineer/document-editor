import { describe, expect, it } from 'vitest';
import { arrangeEntries } from './catalog-entries.js';
import type { CatalogEntry, ContentsKind } from './contents-kinds.js';

const entry = (group: string, pos: number): CatalogEntry => ({
  kind: 'cited',
  level: 0,
  number: '',
  text: group,
  pos,
  page: 1,
  group,
});

const kind: ContentsKind = { nodes: [], group: () => '', groups: ['First'] };

describe('grouped entries', () => {
  it('DOCE-CONTENTS-1.4 orders the groups a kind does not rank in the fixed collation, numbers by value', () => {
    const entries = [
      entry('Group 10', 1),
      entry('éclair', 2),
      entry('Group 9', 3),
      entry('First', 4),
      entry('Eclipse', 5),
    ];
    const arranged = arrangeEntries(
      { cited: entries },
      { cited: kind },
      { firstContents: null, markerPositions: new Map() },
    );
    expect(arranged.cited?.map((each) => each.group)).toEqual([
      'First',
      'éclair',
      'Eclipse',
      'Group 9',
      'Group 10',
    ]);
  });
});
