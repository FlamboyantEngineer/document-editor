// Draws the fixed-width rows of variable values, and the words broken where lines start inside
// them, from their forced blocks' layout tables. The page variables keep the original word widgets
// in state for reading by layout and projection.

import type { EditorState } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { reservedValueTree, valueWordTree } from '../document/print-lines.js';
import { printNodes, type PrintTree } from '../document/print-tree.js';
import { specValue } from '../engine/decoration-spec.js';
import { type LineMark, valueWordBreaks } from '../layout-engine/line-marks.js';
import { isLineTable, type ValueBoxAt } from '../layout-engine/line-table.js';
import { isBoolean, isNumber, isString } from '../utils/value-guards.js';
import { decorationSpec, setParts } from './decoration-parts.js';
import { forcedLinesKey } from './forced-lines.js';
import { forcedRegionsKey } from './forced-regions.js';
import type { DrawnLines } from './text-engine-types.js';

// What a variable's words are drawn with, by the position inside the variable: its reserved rows
// and the breaks inside its words.
interface Slot {
  readonly rows: ValueBoxAt[];
  readonly splits: LineMark[];
}
type Slots = ReadonlyMap<number, Slot>;
const bySet = new WeakMap<DecorationSet, Slots>();
const noBoxes: Slots = new Map();

function slotAt(slots: Map<number, Slot>, at: number): Slot {
  const slot = slots.get(at) ?? { rows: [], splits: [] };
  slots.set(at, slot);
  return slot;
}

const isDrawnLines = (value: unknown): value is DrawnLines =>
  isLineTable(value) && 'justify' in value && isBoolean(value.justify);

function boxesOf(set: DecorationSet): Slots {
  if (set === DecorationSet.empty) return noBoxes;
  const kept = bySet.get(set);
  if (kept) return kept;
  const { local, children } = setParts(set);
  const result = new Map<number, Slot>();
  for (const block of local) {
    const table = specValue(block, 'forcedLines', isDrawnLines);
    if (!table) continue;
    for (const box of table.valueBoxes ?? [])
      slotAt(result, block.from + 1 + box.at).rows.push(box);
    if (table.lines.some((line) => line.wordOffset !== undefined))
      for (const mark of valueWordBreaks(table))
        slotAt(result, block.from + 1 + mark.from).splits.push(mark);
  }
  for (let index = 0; index < children.length; index += 3) {
    const start = children[index];
    const child = children[index + 2];
    if (!isNumber(start) || !(child instanceof DecorationSet)) continue;
    for (const [at, slot] of boxesOf(child)) result.set(start + 1 + at, slot);
  }
  bySet.set(set, result);
  return result;
}

interface VariableWord {
  readonly key: string;
  readonly side: number;
  readonly text: string;
}

// The word of a variable a widget draws, as its spec names it; none for another widget.
function variableWord(widget: Decoration | undefined): VariableWord | undefined {
  if (!widget) return undefined;
  const { key, side, text } = decorationSpec(widget);
  return isString(key) && isNumber(side) && isString(text) ? { key, side, text } : undefined;
}

interface Changes {
  readonly old: Decoration[];
  readonly made: Decoration[];
}

// A widget drawing a tree in place of a variable's word widgets.
function drawnWidget(at: number, tree: PrintTree, spec: { key: string; side: number }) {
  return Decoration.widget(
    at,
    (view) =>
      printNodes(view.dom.ownerDocument, [tree])[0] ?? view.dom.ownerDocument.createElement('span'),
    { ...spec, ignoreSelection: true },
  );
}

// The word widgets drawn inside a variable, by side.
function wordsAt(set: DecorationSet, at: number): Map<number, Decoration> {
  const words = new Map<number, Decoration>();
  for (const widget of set.find(at, at)) {
    const spec = variableWord(widget);
    if (widget.from === at && spec) words.set(spec.side, widget);
  }
  return words;
}

function reserveRows(
  words: ReadonlyMap<number, Decoration>,
  { at, rows }: { at: number; rows: readonly ValueBoxAt[] },
  changes: Changes,
) {
  for (const { side, through, width } of rows) {
    const band: Decoration[] = [];
    for (let word = side; word <= through; word += 2) {
      const widget = words.get(word);
      if (widget) band.push(widget);
    }
    const first = variableWord(band[0]);
    if (!first || band.length !== (through - side) / 2 + 1) continue;
    const text = band.map((word) => variableWord(word)?.text ?? '').join('');
    const tree = reservedValueTree(text, width);
    const key = `${first.key}|reserved:${String(through)}:${width.toFixed(3)}:${text}`;
    for (const widget of band) changes.old.push(widget);
    changes.made.push(drawnWidget(at, tree, { key, side }));
  }
}

// Each word a line starts inside drawn with the line's break at its character (`valueWordTree`).
function splitWords(
  words: ReadonlyMap<number, Decoration>,
  { at, splits }: { at: number; splits: readonly LineMark[] },
  changes: Changes,
) {
  const bySide = new Map<number, LineMark[]>();
  for (const mark of splits)
    bySide.set(mark.side ?? -1, [...(bySide.get(mark.side ?? -1) ?? []), mark]);
  for (const [side, marks] of bySide) {
    const widget = words.get(side);
    if (!widget) continue;
    const word = variableWord(widget);
    if (!word) continue;
    const cuts = marks.map((mark) => `${String(mark.split)}:${mark.class}:${mark.style ?? ''}`);
    const key = `${word.key}|split:${cuts.join(',')}`;
    changes.old.push(widget);
    changes.made.push(drawnWidget(at, valueWordTree(word.text, marks), { key, side }));
  }
}

const drawn = new WeakMap<
  DecorationSet,
  { body: DecorationSet; regions: DecorationSet; result: DecorationSet }
>();

/**
 * The value widgets as drawn, using the measured rows and the breaks inside words for each page
 * drawn on forced lines.
 */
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
  const changes: Changes = { old: [], made: [] };
  for (const slots of [boxesOf(body), boxesOf(regions)])
    for (const [at, { rows, splits }] of slots) {
      const words = wordsAt(set, at);
      reserveRows(words, { at, rows }, changes);
      splitWords(words, { at, splits }, changes);
    }
  const result = changes.made.length ? set.remove(changes.old).add(state.doc, changes.made) : set;
  drawn.set(set, { body, regions, result });
  return result;
}
