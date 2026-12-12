// Input on the paged projection, routed to the canonical state. Keys that edit and paste run as
// commands on the canonical state (`ProjectionView.run`). Changes the browser makes in the DOM
// (typing, IME composition, spellcheck replacements, drag and drop) cannot be refused without
// redrawing under the writer, so they arrive as projection transactions: each step is mapped onto
// the canonical state and paired with its mirror, so the DOM keeps what the browser drew. A column
// resized on one part of a split table sets the canonical table's column, so every part follows.

import { baseKeymap, chainCommands } from 'prosemirror-commands';
import { keydownHandler } from 'prosemirror-keymap';
import type { Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import {
  type Command,
  type EditorState,
  type Selection,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import { cellAround, TableMap } from 'prosemirror-tables';
import { ReplaceAroundStep, type Step } from 'prosemirror-transform';
import type { EditorView } from 'prosemirror-view';
import { bodyReplacement, isBodySelection } from '../engine/body-selection.js';
import { isSectionTextSelection } from '../engine/section-text-selection.js';
import { keepInputTiming } from '../engine/transaction-kind.js';
import { isFields, isNumber } from '../utils/value-guards.js';
import { characterWidth } from './graphemes.js';
import type { ProjectionMap } from './projection-map.js';
import {
  canonicalSelection,
  footnoteSelectionIn,
  projectionSelection,
  repeatedHeaderSelectionIn,
} from './selection-mirror.js';
import { wordKeys } from './word-keys.js';

/** The two documents an input reads: the canonical state, the projection's state and their map. */
interface InputSource {
  readonly canonical: EditorState;
  readonly projection: EditorState;
  readonly map: ProjectionMap;
}

/** A projection edit routed: the canonical transaction, its mirror on the projection, the map. */
interface RoutedEdit {
  readonly canonical: Transaction;
  readonly projection: Transaction;
  readonly map: ProjectionMap;
  /** Whether a step touched a page break, after which the map is built again from the pages. */
  readonly atBreak: boolean;
}

/**
 * Deletes the character before (-1) or after (1) an empty selection inside a textblock, as the
 * browser would in its DOM, its whole grapheme cluster; the canonical state has none.
 */
export function deleteCharacter(direction: -1 | 1): Command {
  return (state, dispatch) => {
    const $cursor = state.selection instanceof TextSelection ? state.selection.$cursor : null;
    if (!$cursor) return false;
    const { pos } = $cursor;
    if (pos === (direction < 0 ? $cursor.start() : $cursor.end())) return false;
    const width = characterWidth($cursor, direction);
    const [from, to] = direction < 0 ? [pos - width, pos] : [pos, pos + width];
    dispatch?.(state.tr.delete(from, to).scrollIntoView());
    return true;
  };
}

// Whether a position is at the start or end of a split block's part, where both sides of a page
// break are one canonical position, or in a table's header row, which a continued part repeats.
// Two edits there, one on each side of the break or one in each copy, leave their order to the
// edges of the extended map's ranges, which do not keep it. A text block's edge inside a part, away
// from the part's own edges, is one place on the pages: typing at the end of a line in a long list
// or table builds no map again (DOCE-PAGINATION-7.31).
function atBreak(doc: ProseMirrorNode, pos: number): boolean {
  if (pos < 0 || pos > doc.content.size) return false;
  const $pos = doc.resolve(pos);
  if (!$pos.parent.isTextblock) return false;
  let atStart = $pos.parentOffset === 0;
  let atEnd = $pos.parentOffset === $pos.parent.content.size;
  if (!atStart && !atEnd) return false;
  if (inHeaderRow($pos)) return true;
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if (isNumber($pos.node(depth).attrs.splitPartIndex)) return true;
    const index = $pos.index(depth - 1);
    atStart &&= index === 0;
    atEnd &&= index === $pos.node(depth - 1).childCount - 1;
    if (!atStart && !atEnd) return false;
  }
  return false;
}

// Whether a position is in one of a split table part's header rows, which every part repeats.
function inHeaderRow($pos: ResolvedPos): boolean {
  for (let depth = $pos.depth - 1; depth > 0; depth -= 1) {
    const table = $pos.node(depth);
    const headers: unknown = table.attrs.projectedHeaderRows;
    if (!isNumber(table.attrs.splitPartIndex) || !isNumber(headers)) continue;
    if ($pos.index(depth) < headers) return true;
  }
  return false;
}

// The range a step replaces or marks, when it has one.
function stepRange(step: Step): { readonly from: number; readonly to: number } | null {
  const from = 'from' in step ? step.from : undefined;
  const to = 'to' in step ? step.to : undefined;
  return isNumber(from) && isNumber(to) ? { from, to } : null;
}

/** Whether a step's range starts or ends at a page break inside a split block. */
export function touchesBreak(step: Step, doc: ProseMirrorNode): boolean {
  const range = stepRange(step);
  return range !== null && (atBreak(doc, range.from) || atBreak(doc, range.to));
}

// The node types that hold a page's regions, which an edit taken as the browser made it never
// crosses.
const PAGE_STRUCTURE = new Set(['doc', 'page_section', 'page']);

// Whether a step's range lies inside one region of one page.
function withinRegion(step: Step, doc: ProseMirrorNode): boolean {
  const range = stepRange(step);
  if (!range) return false;
  const $from = doc.resolve(range.from);
  const shared = $from.node($from.sharedDepth(range.to));
  return !PAGE_STRUCTURE.has(shared.type.name);
}

/** Replays a replacement once in each canonical section body, independently of its page splits. */
export function routeBodyReplacement(tr: Transaction, state: EditorState): Transaction | null {
  const slice = bodyReplacement(tr);
  if (!slice || !(isBodySelection(state.selection) || isSectionTextSelection(state.selection)))
    return null;
  const replacement = state.tr.replaceSelection(slice);
  copyMeta(tr, replacement);
  return tr.scrolledIntoView ? replacement.scrollIntoView() : replacement;
}

/** Whether a projection transaction only sets cell widths, as a column resize does. */
export function isColumnWidthChange(tr: Transaction): boolean {
  return (
    tr.steps.length > 0 &&
    tr.steps.every((step) => {
      if (!(step instanceof ReplaceAroundStep)) return false;
      const role = tr.before.nodeAt(step.from)?.type.spec.tableRole as unknown;
      return role === 'cell' || role === 'header_cell';
    })
  );
}

// Carries each step to the canonical state and mirrors it on the pages. Returns the map of the
// browser's final document, or null when a step cannot be placed.
function routeSteps(tr: Transaction, target: RoutedEdit): ProjectionMap | null {
  const { canonical: ctr, projection: ptr } = target;
  let { map } = target;
  // The browser may keep editing one copy while the mirror also edits the other copies.
  let browser = map;
  let crossed = false;
  const placed = tr.steps.every((step, index) => {
    const routed = browser.mapStep(step, 'toCanonical');
    if (!routed || ctr.maybeStep(routed).failed) return false;
    crossed ||= touchesBreak(step, browser.projection);
    const browserAfter = tr.docs[index + 1] ?? tr.doc;
    const echo = map.mirror(routed, ctr.doc);
    const matches = echo?.projection.eq(browserAfter);
    // An edit in a repeated row or note comes back on all of its copies.
    if (echo && (matches || echo.steps.length > 1 || browser !== map)) {
      for (const each of echo.steps) ptr.step(each);
      browser = matches
        ? echo.map
        : browser.advance({
            projectionStep: step,
            projection: browserAfter,
            canonicalStep: routed,
            canonical: ctr.doc,
          });
      map = echo.map;
      return true;
    }
    // Taking the browser's step directly is safe only while both projections are the same.
    if (browser !== map || !withinRegion(step, ptr.doc) || ptr.maybeStep(step).failed) return false;
    map = map.advance({
      projectionStep: step,
      projection: ptr.doc,
      canonicalStep: routed,
      canonical: ctr.doc,
    });
    browser = map;
    return true;
  });
  if (!placed) return null;
  Object.assign(target, { map: map.on(ptr.doc), atBreak: crossed });
  return browser;
}

// The browser selection is already in the document after its edit. When the mirror took
// different steps, carry it through the common canonical document to the echoed pages.
function routedSelection(tr: Transaction, target: RoutedEdit, browser: ProjectionMap): Selection {
  const { projection: ptr, canonical, map } = target;
  if (!ptr.doc.eq(tr.doc)) {
    const note = footnoteSelectionIn(tr.selection, ptr.doc);
    if (note) return note;
    const selected = canonicalSelection(browser, tr.selection, canonical.doc);
    if (!selected) return ptr.selection;
    const near = repeatedHeaderSelectionIn(tr.selection, ptr.doc) ?? ptr.selection;
    return projectionSelection(map, selected, near);
  }
  return TextSelection.between(
    ptr.doc.resolve(tr.selection.anchor),
    ptr.doc.resolve(tr.selection.head),
  );
}

/**
 * A projection edit the browser made in the DOM, routed: each step mapped onto the canonical state
 * and paired with its mirror. Null when a step cannot be placed, and the projection then refuses
 * the edit.
 */
export function routeDomChange(tr: Transaction, source: InputSource): RoutedEdit | null {
  const target = {
    canonical: keepInputTiming(source.canonical.tr, tr),
    projection: source.projection.tr,
    map: source.map,
    atBreak: false,
  };
  const browser = routeSteps(tr, target);
  if (!browser) return null;
  const selection = routedSelection(tr, target, browser);
  target.projection.setSelection(selection);
  // A selection that only followed the edit, as typing's does, follows it on the canonical state
  // too: mapped across a page break, it could land on the wrong side of the new text.
  const followed = tr.selection.eq(source.projection.selection.map(tr.doc, tr.mapping));
  const mapped = followed ? null : canonicalSelection(browser, tr.selection, target.canonical.doc);
  if (mapped) target.canonical.setSelection(mapped);
  return target;
}

function columnWidths(node: ProseMirrorNode): readonly unknown[] {
  const widths: unknown = node.attrs.colwidth;
  return Array.isArray(widths) ? widths : [];
}

// The column a resize on the projection changed, and its new width.
function resizedColumn(tr: Transaction) {
  // A resize sets the cell's attributes, a replacement around its content.
  const step = tr.steps[0];
  if (!(step instanceof ReplaceAroundStep)) return null;
  const { from } = step;
  const before = tr.before.nodeAt(from);
  const after = tr.doc.nodeAt(from);
  const $cell = tr.doc.resolve(from);
  const part = $cell.parent.type.spec.tableRole === 'row' ? $cell.node(-1) : null;
  if (!before || !after || part?.type.spec.tableRole !== 'table') return null;
  const changed = columnWidths(after).findIndex(
    (width, index) => width !== columnWidths(before)[index],
  );
  const width = columnWidths(after)[changed];
  if (changed < 0 || width === undefined) return null;
  const column = TableMap.get(part).findCell(from - $cell.start(-1)).left + changed;
  return { from, column, width };
}

// The canonical table around a canonical position, and where its content starts.
function tableAround(doc: ProseMirrorNode, pos: number) {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.spec.tableRole === 'table') {
      return { table: $pos.node(depth), start: $pos.start(depth) };
    }
  }
  return null;
}

/**
 * A column resized on one part of a split table, as a canonical transaction that sets the width on
 * the canonical table's column; null when the resize cannot be placed.
 */
export function routeColumnWidth(tr: Transaction, source: InputSource): Transaction | null {
  const resized = resizedColumn(tr);
  const at = resized ? source.map.toCanonical(resized.from + 1, 1) : null;
  const found = at === null ? null : tableAround(source.canonical.doc, at);
  if (!resized || !found) return null;
  const { table, start } = found;
  const tableMap = TableMap.get(table);
  const ctr = source.canonical.tr;
  for (let row = 0; row < tableMap.height; row += 1) {
    const index = row * tableMap.width + resized.column;
    if (row && tableMap.map[index] === tableMap.map[index - tableMap.width]) continue;
    const pos = tableMap.map[index];
    const node = pos === undefined ? null : table.nodeAt(pos);
    if (!node || pos === undefined) continue;
    const widths = columnWidths(node);
    const colwidth: unknown[] = widths.length
      ? [...widths]
      : Array<number>(Number(node.attrs.colspan)).fill(0);
    colwidth[resized.column - tableMap.colCount(pos)] = resized.width;
    ctr.setNodeMarkup(start + pos, null, { ...node.attrs, colwidth });
  }
  return ctr;
}

/** The canonical position of the cell under a pointer on the projection; null outside a cell. */
export function canonicalCellAt(
  view: EditorView,
  source: Pick<InputSource, 'canonical' | 'map'>,
  event: MouseEvent,
): number | null {
  const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
  const $cell = found ? cellAround(view.state.doc.resolve(found.pos)) : null;
  const at = $cell ? source.map.toCanonical($cell.pos + 1, 1) : null;
  const $canonical = at === null ? null : cellAround(source.canonical.doc.resolve(at));
  return $canonical ? $canonical.pos : null;
}

/** What the projection's keys run: canonical commands, and moves across a page break. */
interface KeyRouting {
  /** Further commands on the canonical state by key. */
  readonly keys?: Readonly<Record<string, Command>> | undefined;
  /** Runs a command on the canonical state, with the projection's selection mirrored there. */
  run(command: Command): boolean;
  /** Moves the caret a character across a page break inside a split block; false elsewhere. */
  across(move: { readonly direction: -1 | 1; readonly extend: boolean }): boolean;
  /** The canonical plugins' own keys, after the host's and before Enter, Backspace and Delete. */
  delegate?: ((event: KeyboardEvent) => boolean) | undefined;
}
const keep = () => false;

/**
 * The projection's key handler: arrows cross a page break inside a split block by a character;
 * then the host's keys, the canonical plugins' keys, and Enter, Backspace and Delete run on the
 * canonical state.
 */
export function projectionKeys(routing: KeyRouting) {
  const canonical =
    (command: Command): Command =>
    () =>
      routing.run(command);
  const across = (direction: -1 | 1, extend: boolean) => () =>
    routing.across({ direction, extend });
  const arrows = keydownHandler({
    ArrowLeft: across(-1, false),
    ArrowRight: across(1, false),
    'Shift-ArrowLeft': across(-1, true),
    'Shift-ArrowRight': across(1, true),
  });
  const hostKeys = keydownHandler(
    Object.fromEntries(
      Object.entries(routing.keys ?? {}).map(([key, command]) => [key, canonical(command)]),
    ),
  );
  const baseKeys = keydownHandler({
    ...wordKeys((command) => routing.run(command)),
    Enter: canonical(baseKeymap.Enter ?? keep),
    Backspace: canonical(chainCommands(baseKeymap.Backspace ?? keep, deleteCharacter(-1))),
    Delete: canonical(chainCommands(baseKeymap.Delete ?? keep, deleteCharacter(1))),
  });
  return (view: EditorView, event: KeyboardEvent): boolean =>
    arrows(view, event) ||
    hostKeys(view, event) ||
    (routing.delegate?.(event) ?? false) ||
    baseKeys(view, event);
}

/** Carries a projection transaction's meta, such as a composition's, over to its routed mirror. */
export function copyMeta(from: Transaction, to: Transaction): void {
  // ProseMirror keeps a transaction's meta in a field of its own that it does not type.
  const meta: unknown = Object.getOwnPropertyDescriptor(from, 'meta')?.value;
  if (!isFields(meta)) return;
  for (const [key, value] of Object.entries(meta)) to.setMeta(key, value);
}
