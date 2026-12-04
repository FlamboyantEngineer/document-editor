// The blocks an older version held and a newer one lost, as changes placed in the newer version:
// each is placed at the newer version's next block it still holds, or after its last, and shows
// between the newer version's blocks (`version-deleted-blocks.ts`).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Writable } from '../utils/writable.js';
import type { VersionBlock } from './version-collect.js';
import type { VersionChange } from './version-compare.js';
import { captionOwner } from './version-count-groups.js';
import { type DeletedBlock, placeDeletedBlocks } from './version-deleted-blocks.js';
import { tableText } from './version-tables.js';

/** What deleted blocks are placed by: the versions, the newer one's blocks and last, the tables gone whole. */
interface DeletionPlaces {
  readonly versions: { readonly older: ProseMirrorNode; readonly newer: ProseMirrorNode };
  readonly newerByKey: ReadonlyMap<string, VersionBlock>;
  readonly last: VersionBlock | undefined;
  readonly tables: ReadonlySet<string>;
}

// A whole table deleted, from its blocks, in order, is one deletion; a caption counts with its
// object.
function deletionsTogether(pending: readonly VersionBlock[], tables: ReadonlySet<string>) {
  const groups: {
    id: string | null;
    text: string;
    first: VersionBlock;
    table?: boolean;
    countsWith?: string;
  }[] = [];
  for (const block of pending) {
    const table = block.table && tables.has(block.table.id) ? block.table.id : null;
    const last = groups.at(-1);
    const owner = captionOwner(block);
    if (table === null) {
      const group = { id: block.id, text: block.text, first: block };
      groups.push(owner === null ? group : { ...group, countsWith: owner });
    } else if (last?.table && last.id === table) continue;
    else {
      const blocks = pending.filter((each) => each.table?.id === table);
      groups.push({ id: table, text: tableText(blocks), first: block, table: true });
    }
  }
  return groups;
}

const firstPart = (block: VersionBlock) => block.parts[0] ?? { from: 0, to: 0 };
const lastPart = (block: VersionBlock) => block.parts.at(-1) ?? { from: 0, to: 0 };

// The positions of the older version's blocks the newer one still holds, in order.
const keptPositions = (older: readonly VersionBlock[], newerByKey: DeletionPlaces['newerByKey']) =>
  older
    .filter((block) => newerByKey.has(block.key))
    .flatMap((block) => block.parts.map((part) => part.from));

/**
 * The older version's blocks the newer one lost, as deletions: each placed at the newer version's
 * next block it still holds, or after its last, and shown between the newer version's blocks.
 * Footnote entries are neither placed nor places: a deleted footnote shows as its struck marker.
 */
export function deletionsOf(
  older: readonly VersionBlock[],
  places: DeletionPlaces,
): VersionChange[] {
  const { versions, newerByKey, last, tables } = places;
  const kept = keptPositions(older, newerByKey);
  const changes: VersionChange[] = [];
  let pending: VersionBlock[] = [];
  let before: VersionBlock | undefined;
  const place = (at: VersionChange['at'], after: VersionBlock | undefined) => {
    // With no block kept, they show after the newer version's last block, as they are placed.
    const neighbours = { before: before ?? (after ? undefined : last), after };
    const shown = placeDeletedBlocks(versions, { deleted: pending, kept, neighbours });
    for (const { id, text, table, first, countsWith } of deletionsTogether(pending, tables)) {
      const block: DeletedBlock | undefined = shown.get(first);
      const deletion: Writable<VersionChange> = {
        kind: 'deletion',
        id,
        parts: [],
        at,
        text,
        previousText: text,
        segments: [],
        positions: [],
      };
      if (block) deletion.shown = block;
      if (table) deletion.table = table;
      if (countsWith !== undefined) deletion.countsWith = countsWith;
      changes.push(deletion);
    }
    pending = [];
  };
  for (const block of older) {
    if (block.note !== undefined) continue;
    const newer = newerByKey.get(block.key);
    if (!newer) pending.push(block);
    else {
      if (pending.length) place({ ...firstPart(newer), after: false }, newer);
      before = newer;
    }
  }
  if (pending.length) place(last ? { ...lastPart(last), after: true } : null, undefined);
  return changes;
}
