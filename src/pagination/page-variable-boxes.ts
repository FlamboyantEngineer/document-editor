// Draws the fixed-width rows of variable values from their forced blocks' layout tables. The
// page variables keep the original word widgets in state for reading by layout and projection.

import type { EditorState } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { reservedValueTree } from '../document/print-lines.js';
import { printNodes } from '../document/print-tree.js';
import type { ValueBoxAt } from '../layout-engine/line-table.js';
import { forcedLinesKey } from './forced-lines.js';
import { forcedRegionsKey } from './forced-regions.js';
import type { DrawnLines } from './text-engine-types.js';

type Slots = ReadonlyMap<number, ValueBoxAt[]>;
const bySet = new WeakMap<DecorationSet, Slots>();
const noBoxes: Slots = new Map();

// The internal layout of the sets `makeSet` builds: local decorations, then triples of a child
// node's start, end and set. Kept child sets keep their reserved rows as well.
interface SetParts {
  readonly local: readonly Decoration[];
  readonly children: readonly (number | DecorationSet)[];
}

function boxesOf(set: DecorationSet): Slots {
  if (set === DecorationSet.empty) return noBoxes;
  const kept = bySet.get(set);
  if (kept) return kept;
  const { local, children } = set as unknown as SetParts;
  const result = new Map<number, ValueBoxAt[]>();
  for (const block of local) {
    const table = (block.spec as { forcedLines?: DrawnLines }).forcedLines;
    for (const box of table?.valueBoxes ?? []) {
      const at = block.from + 1 + box.at;
      const rows = result.get(at);
      if (rows) rows.push(box);
      else result.set(at, [box]);
    }
  }
  for (let index = 0; index < children.length; index += 3) {
    const start = children[index] as number;
    const child = children[index + 2] as DecorationSet;
    for (const [at, boxes] of boxesOf(child)) result.set(start + 1 + at, boxes);
  }
  bySet.set(set, result);
  return result;
}

interface VariableWord {
  readonly key: string;
  readonly side: number;
  readonly text: string;
}

function reserveRows(
  set: DecorationSet,
  { at, rows }: { at: number; rows: readonly ValueBoxAt[] },
  changes: { old: Decoration[]; made: Decoration[] },
) {
  const words = new Map<number, Decoration>();
  for (const widget of set.find(at, at)) {
    const spec = widget.spec as VariableWord;
    if (widget.from === at && typeof spec.text === 'string') words.set(spec.side, widget);
  }
  for (const { side, through, width } of rows) {
    const band: Decoration[] = [];
    for (let word = side; word <= through; word += 2) {
      const widget = words.get(word);
      if (widget) band.push(widget);
    }
    const first = band[0]?.spec as VariableWord | undefined;
    if (!first || band.length !== (through - side) / 2 + 1) continue;
    const text = band.map((word) => (word.spec as VariableWord).text).join('');
    const tree = reservedValueTree(text, width);
    const key = `${first.key}|reserved:${String(through)}:${width.toFixed(3)}:${text}`;
    for (const widget of band) changes.old.push(widget);
    changes.made.push(
      Decoration.widget(
        at,
        (view) =>
          printNodes(view.dom.ownerDocument, [tree])[0] ??
          view.dom.ownerDocument.createElement('span'),
        { key, side, ignoreSelection: true },
      ),
    );
  }
}

const drawn = new WeakMap<
  DecorationSet,
  { body: DecorationSet; regions: DecorationSet; result: DecorationSet }
>();

/** The value widgets as drawn, using the measured rows for each page drawn on forced lines. */
export function withVariableBoxes(state: EditorState, set: DecorationSet): DecorationSet {
  if (set === DecorationSet.empty) return set;
  // The state's body drawing already contains the row boxes. A drawing updated to add an
  // inserted comparison word changes where a row lands, but neither its range nor its width.
  const body = forcedLinesKey.getState(state)?.decorations;
  if (!body) return set;
  const plugin = forcedRegionsKey.get(state);
  const decorations = plugin?.props.decorations?.call(plugin, state);
  const regions = decorations instanceof DecorationSet ? decorations : DecorationSet.empty;
  const kept = drawn.get(set);
  if (kept?.body === body && kept.regions === regions) return kept.result;
  const changes = { old: [] as Decoration[], made: [] as Decoration[] };
  for (const slots of [boxesOf(body), boxesOf(regions)])
    for (const [at, rows] of slots) reserveRows(set, { at, rows }, changes);
  const result = changes.made.length ? set.remove(changes.old).add(state.doc, changes.made) : set;
  drawn.set(set, { body, regions, result });
  return result;
}
