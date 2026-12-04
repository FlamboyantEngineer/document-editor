// The lines of a split block's part that a later part goes on from (DOCE-PAGINATION-3.7): the
// part is laid out with that later part's content after it, and keeps the lines before its own
// end, so they are the whole block's lines the split was planned on, its last a wrapped line.
// Laid out alone, its last item would end the block: inline code would fit its end padding, a
// word broken at the split would be measured whole, and its last line would take an ending
// line's width, none of which the whole block's line did.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Writable } from '../utils/writable.js';
import type { LineTable } from './line-table.js';
import type { TextBlockLayout } from './text-layout.js';

/**
 * A part's lines, `lay` laying a block out with its prepared runs kept by `holder`: those of the
 * part laid out with `next`, the part that continues it, before its own end; alone, its last line
 * wrapping, when no line of the two starts there.
 */
export function layoutPart(
  lay: (block: ProseMirrorNode, holder: ProseMirrorNode) => TextBlockLayout,
  part: ProseMirrorNode,
  next: ProseMirrorNode,
): TextBlockLayout {
  const joined = lay(joinedPart(part, next), part);
  const table = joined.ok ? linesBefore(joined.table, part.content.size) : null;
  if (table) return { ok: true, table };
  const alone = lay(part, part);
  return alone.ok ? { ok: true, table: wrappedAtEnd(alone.table) } : alone;
}

/** A part with the content of the part that goes on from it after its own. */
function joinedPart(part: ProseMirrorNode, next: ProseMirrorNode): ProseMirrorNode {
  return part.type.create(part.attrs, part.content.append(next.content), part.marks);
}

/** A part's lines laid out alone, its last line wrapping as the whole block's does there. */
function wrappedAtEnd(table: LineTable): LineTable {
  const last = table.lines.at(-1);
  if (last?.end !== 'end') return table;
  return { ...table, lines: [...table.lines.slice(0, -1), { ...last, end: 'wrap' }] };
}

const valuesBefore = <Value extends { at: number }>(
  values: readonly Value[] | undefined,
  end: number,
) => values?.filter(({ at }) => at < end) ?? [];

/**
 * A joined part's table cut to the part's own content, `end` long: its lines before `end`, the
 * last of them wrapping, with the reserved boxes and hidden ranges inside them; null when no line
 * of the joined table starts at `end`, where the split was planned.
 */
function linesBefore(table: LineTable, end: number): LineTable | null {
  const count = table.lines.findIndex((line) => line.from >= end);
  if (count < 1 || table.lines[count]?.from !== end) return null;
  const kept = table.lines.slice(0, count);
  const last = kept.at(-1);
  if (last) kept[count - 1] = { ...last, to: end, end: 'wrap' };
  const height = kept.reduce((sum, line) => sum + line.height, 0);
  const { reserved, hidden, valueWords, valueBoxes, ...rest } = table;
  const boxes = reserved?.filter((box) => box.from < end) ?? [];
  const words = valuesBefore(valueWords, end);
  const values = valuesBefore(valueBoxes, end);
  const ranges = (hidden ?? []).flatMap(([from, to]): (readonly [number, number])[] =>
    from < end ? [[from, Math.min(to, end)]] : [],
  );
  const lineTable: Writable<LineTable> = { ...rest, lines: kept, height };
  if (boxes.length) lineTable.reserved = boxes;
  if (ranges.length) lineTable.hidden = ranges;
  if (words.length) lineTable.valueWords = words;
  if (values.length) lineTable.valueBoxes = values;
  return lineTable;
}
