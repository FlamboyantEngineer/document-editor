// What a change counts with, so one change of the document counts once however many blocks show it
// (DOCE-VERSIONS-1.13): the blocks of a table row that moved whole are one move, and a caption that
// comes or goes counts with its object, such as the code block deleted with it.

import { CAPTION_TYPES } from '../model/schema/caption-content.js';

/** A block as counting reads it: its key, id, kind, container and table row. */
interface CountedBlock {
  readonly key: string;
  readonly id: string | null;
  readonly type: string;
  /** The element id of the innermost container that has one: a caption's object's. */
  readonly parent: string | null;
  readonly table: { readonly row: number | null } | null;
}

/** For a caption, the element id of its object, which an insertion or a deletion counts with. */
export const captionOwner = (block: CountedBlock): string | null =>
  block.id === null && CAPTION_TYPES.has(block.type) ? block.parent : null;

/**
 * The key the moves of each table row whose blocks all moved count with, by the row's place in the
 * newer version; `moved` says whether a block moved.
 */
export function rowsMovedWhole<Block extends CountedBlock>(
  blocks: readonly Block[],
  moved: (block: Block) => boolean,
): Map<number, string> {
  const rows = new Map<number, boolean>();
  for (const block of blocks) {
    const row = block.table?.row ?? null;
    if (row !== null) rows.set(row, (rows.get(row) ?? true) && moved(block));
  }
  const whole = new Map<number, string>();
  for (const [row, all] of rows) if (all) whole.set(row, `row@${String(row)}`);
  return whole;
}

/** What a change counts with, as `countsWith` gives it: changes of one kind sharing it count once. */
export const countGroupOf = (change: {
  readonly id: string | null;
  readonly countsWith?: string | undefined;
}): string | null => change.countsWith ?? change.id;
