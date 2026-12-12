// What a paged projection does between its two documents: send input to the canonical state,
// mirror canonical changes onto the pages, route the browser's own edits and lay the pages out. A
// session holds both states, the map between them and the state the pages are laid out from, and
// every step reads it. The
// projection's state is the session's to change; whatever renders it is told of each new one.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Command, EditorState, Transaction } from 'prosemirror-state';
import type { Transform } from 'prosemirror-transform';
import type { EditorView } from 'prosemirror-view';
import type { FragmentRules, ResolvedFootnoteSettings } from '../model/index.js';
import { readDomSelection } from '../utils/dom-selection.js';
import { isString } from '../utils/value-guards.js';
import type { holdCellSelection } from './cell-drag.js';
import { redrawRefused } from './dropped-composition.js';
import { type Showing, shownBy } from './layout-latency.js';
import type { LayoutPace } from './layout-pace.js';
import { traceLayout, writeTrace } from './layout-trace.js';
import { afterComposition, frameIn, type settleEdits } from './layout-triggers.js';
import type { createPageMapScope } from './page-map.js';
import type { PagedProjectionOptions } from './projection.js';
import {
  copyMeta,
  isColumnWidthChange,
  routeBodyReplacement,
  routeColumnWidth,
  routeDomChange,
} from './projection-input.js';
import { applyProjectionLayout } from './projection-layout.js';
import { createProjectionMap, type ProjectionMap } from './projection-map.js';
import { chainSteps, mirrorChange } from './projection-mirror.js';
import { readyEngine } from './ready-engine.js';
import {
  canonicalSelection,
  selectionAcrossBreak,
  showsCellSelection,
} from './selection-mirror.js';
import type { TypingProbe } from './typing-probe.js';
import type { TypingReveal } from './typing-reveal.js';

/** Marks the transactions the projection takes: a layout's, or a canonical change mirrored. */
const PROJECTION_META = 'projection-view';

// How many layouts in a row may move the pages with no change in between before the layout counts
// as not converging (DOCE-PAGINATION-7.6).
const LAYOUT_PASSES = 8;

/** A projection's two states, the map between them, and what it counts. */
export interface Session {
  readonly options: PagedProjectionOptions;
  readonly rules: FragmentRules;
  readonly pageMaps: ReturnType<typeof createPageMapScope>;
  readonly cells: ReturnType<typeof holdCellSelection>;
  readonly counts: { refused: number; relaid: number };
  /** The state the pages were last laid out from, with no view (`followDocument`). */
  source: EditorState;
  /** Whether the projection has gone. */
  destroyed: boolean;
  readonly edits: ReturnType<typeof settleEdits>;
  readonly probe: TypingProbe;
  /** Brings the caret into view after typed text, which the pages take without a scroll. */
  reveal?: TypingReveal | undefined;
  readonly pace: LayoutPace;
  canonical: EditorState;
  projection: EditorState;
  /** How the last layout numbered its footnotes. */
  footnoteNumbering: ResolvedFootnoteSettings['numbering'];
  /** Whether the applied layout used provisional math boxes past the math deadline. */
  provisionalMath: boolean;
  /** The canonical document the projection shows: a layout's, then each change mirrored. */
  shown: ProseMirrorNode;
  map: ProjectionMap;
  /** The view that renders the projection, once one is attached; its DOM is read before input. */
  view: EditorView | null;
  cancelLayout: (() => void) | null;
  /** Stops waiting for the attached view's composition to end. */
  cancelComposition: (() => void) | null;
  /** Above 0 while transactions may not go through the view (`quietly`). */
  quiet: number;
}

/**
 * Takes a canonical transaction: applied with what the canonical plugins append to it, and handed
 * to the host's `dispatch`. Gives the transactions applied, the appended ones after it; none when a
 * plugin filtered it out. When the host took another transaction in its place, such as the
 * transaction rewritten as a suggestion, the canonical state is the one that transaction made, so
 * the canonical plugins, as a shared document's binding, never see the one the host refused
 * (DOCE-PAGINATION-7.26).
 */
export function send(session: Session, tr: Transaction): readonly Transaction[] {
  const from = session.canonical;
  const applied = from.applyTransaction(tr);
  session.canonical = applied.state;
  const taken = session.options.dispatch?.(tr, { from, to: applied.state });
  if (!taken) return applied.transactions;
  session.canonical = taken.state;
  return taken.transactions;
}

// The projection's new state, told to whatever renders it.
function setProjection(session: Session, state: EditorState): void {
  session.projection = state;
  showPages(session, session.canonical.doc);
  session.options.onProjection(state);
}

// Records the pages a canonical document is shown on, with the session's map when it holds the
// positions between them, so reading the pages joins none of them (DOCE-PAGINATION-7.18).
function showPages(session: Session, canonical: ProseMirrorNode): void {
  const { map, rules, pageMaps, projection, shown } = session;
  const positions = map.projection === projection.doc && canonical === shown ? map : undefined;
  pageMaps.show(canonical, { pages: projection.doc, rules, positions });
}

// The view that renders the projection, when a transaction may go through it now: not while it
// dispatches one, nor while the host hands in a state, as it renders.
function dispatcher(session: Session): EditorView | null {
  const { view } = session;
  return view && !view.isDestroyed && session.quiet === 0 ? view : null;
}

/**
 * Moves the projection by a transaction of its own: a layout's or a mirror's. It goes through the
 * attached view when it can, so a view whose host renders through React state shows it before the
 * next key, as for the view's own transactions.
 */
export function take(session: Session, tr: Transaction): void {
  tr.setMeta(PROJECTION_META, true);
  const view = dispatcher(session);
  if (view) view.dispatch(tr);
  else setProjection(session, session.projection.apply(tr));
}

/**
 * Has the view build its node views again once the canonical state's plugins change, as the
 * canonical plugins' node views are read through the projection's (DOCE-PAGINATION-7.15).
 */
export function replug(session: Session): void {
  const { projection } = session;
  setProjection(session, projection.reconfigure({ plugins: projection.plugins }));
}

/** Runs a step while transactions may not go through the view, as it dispatches or renders. */
export function quietly(session: Session, run: () => void): void {
  session.quiet += 1;
  try {
    run();
  } finally {
    session.quiet -= 1;
  }
}

// Draws the projection's state again over a DOM change it did not take.
function refuse(session: Session): void {
  session.counts.refused += 1;
  writeTrace(session.options.trace, 'refuse');
  setProjection(session, session.projection);
  redrawRefused(session.view, session.projection, () => requestLayout(session));
}

/** Has the attached view report the selection and changes the browser shows but has not yet. */
function readDom(session: Session): void {
  if (session.view) readDomSelection(session.view);
}

/**
 * Whether the browser shows a selection the view had not read yet, which it reads now and sends on
 * to the canonical state: a newer one than a state that changes only the selection, as after keys
 * pressed while the host still rendered a click's, so that state is not drawn over it.
 */
export function showsNewerSelection(session: Session): boolean {
  const before = session.projection.selection;
  readDom(session);
  return !session.projection.selection.eq(before);
}

/**
 * Mirrors the projection's selection onto the canonical state, unless a cell selection stands: one
 * a drag holds, or one the projection still shows as the caret it is drawn with, which the writer
 * has not moved since, as when a menu acts on the cells.
 */
function syncSelection(session: Session): void {
  const { map, projection, canonical, cells } = session;
  if (cells.held() || showsCellSelection(map, canonical.selection, projection.selection)) return;
  const mapped = canonicalSelection(map, projection.selection, canonical.doc);
  if (mapped && !mapped.eq(canonical.selection)) send(session, canonical.tr.setSelection(mapped));
}

/** Lays the pages out once the scheduler runs, unless a layout is already due. */
export function requestLayout(session: Session): void {
  if (session.destroyed || session.pace.ready.failed()) return;
  session.pace.readiness.pending(() => {
    if (session.cancelLayout) return;
    writeTrace(session.options.trace, 'request');
    const schedule = session.options.schedule ?? frameIn(session.options.element);
    if (!session.destroyed) session.cancelLayout = schedule(() => layout(session));
  });
}

/** Lays the pages out again soon; `remeasure` starts the layout source's plugins over. */
export function refreshLayout(session: Session, remeasure: boolean): void {
  if (session.destroyed || session.pace.ready.failed()) return;
  if (remeasure) session.pace.restart = true;
  session.pace.changed = true;
  session.edits.cancel();
  requestLayout(session);
}

// The selection the browser shows and has not reported yet is the one the new pages keep
// (DOCE-EDITOR-1.4), not the one the layout would draw back over it; but pages that do not show
// the canonical document yet, as when a change could not be mirrored, hold no selection of it;
// nor do pages no view shows yet, which hold the canonical selection they started from.
function keepShownSelection(session: Session): void {
  if (!session.view || session.shown !== session.canonical.doc) return;
  readDom(session);
  // When an alternate reading is exported it can hide the current caret. Never write the
  // nearest visible fallback back into the document while returning to the original markup.
  if (!session.map.isReading) syncSelection(session);
}

// Lays the pages out if all inputs are ready, and steps the projection onto them.
function tryLayout(session: Session): Transaction | 'pending' | 'failed' | null {
  if (session.destroyed) return null;
  const cancel = session.cancelLayout;
  session.cancelLayout = null;
  cancel?.();
  session.edits.cancel();
  const { view, pace, options } = session;
  if (view?.isDestroyed) return null;
  const { trace } = options;
  if (view?.composing) {
    writeTrace(trace, 'skip', () => ({ reason: 'composing' }));
    session.cancelComposition ??= afterComposition(view, () => {
      session.cancelComposition = null;
      requestLayout(session);
    });
    return 'pending';
  }
  session.cancelComposition?.();
  session.cancelComposition = null;
  // Nothing is laid out while the engine loads; a projection without one fails below.
  if (pace.ready.blocked()) return null;
  const ready = readyEngine(session, () => requestLayout(session));
  pace.waitingForEngine = ready === 'pending';
  if (isString(ready)) return ready;
  keepShownSelection(session);
  if (pace.changed) pace.passes = 0;
  else if (pace.passes >= LAYOUT_PASSES) {
    writeTrace(trace, 'fail', () => ({ passes: pace.passes }));
    return 'failed';
  }
  pace.changed = false;
  const traced = traceLayout(trace, options.element.ownerDocument.defaultView);
  const { tr, layouts, pages } = applyProjectionLayout(session, ready, take);
  if (session.destroyed) return null;
  traced(() => ({ layouts, pages }));
  return tr;
}

/** Lays the pages out now, reporting the result outside the layout's failure handling. */
export function layout(session: Session): void {
  const { readiness } = session.pace;
  const result = readiness.failOnThrow(() => tryLayout(session));
  if (result === 'pending') readiness.pending();
  else if (result === 'failed') readiness.fail();
  else if (result) {
    readiness.laidOut(() => isIdle(session));
    session.reveal?.laidOut();
    session.options.onLayout?.(result);
  }
}

// Whether no layout is due: none scheduled, no edit waiting and nothing the pages wait for.
export function isIdle(session: Session): boolean {
  const { cancelLayout, cancelComposition, edits, pace, options } = session;
  return (
    !cancelLayout &&
    !cancelComposition &&
    !edits.waiting() &&
    !pace.ready.blocked() &&
    !pace.waitingForEngine &&
    !options.fontsPending?.()
  );
}

/**
 * The writer paused: lays the pages out, unless typing left every block it reached at the height
 * the latest layout gave it (DOCE-PAGINATION-5.17), and the pages stay as they are.
 */
export function settleTyping(session: Session): void {
  if (!session.probe.unchanged()) return requestLayout(session);
  writeTrace(session.options.trace, 'skip', () => ({ reason: 'same-height' }));
  session.pace.readiness.laidOut(() => isIdle(session));
}

/**
 * Mirrors the canonical state onto the projection from the document shown, by `tr` when it made
 * the state from that document; or lays the pages out at once when a step cannot be placed. The
 * pages are laid out on the next frame or once the writer pauses, and scrolled, as `how` says.
 */
export function showCanonical(session: Session, tr: Transform | null, how: Showing): void {
  const { projection, map, rules, canonical, shown } = session;
  const changed = canonical.doc !== shown;
  // A peer can change a hidden range, or decide a pending change. Mirroring those steps
  // directly would write pending source content onto pages of a different reading.
  if (changed && session.map.isReading) return layout(session);
  const by = changed && tr?.before === shown ? tr : null;
  const mirrored = mirrorChange({ projection, map, rules }, { from: shown, canonical, tr: by });
  if (!mirrored) {
    session.counts.relaid += 1;
    return layout(session);
  }
  session.map = mirrored.map;
  session.shown = canonical.doc;
  take(session, how.scroll ? mirrored.tr.scrollIntoView() : mirrored.tr);
  writeTrace(session.options.trace, 'mirror');
  if (changed) afterChange(session, how.now, mirrored.tr);
}

// A change shown on the pages: laid out on the next frame when `now`, or once the writer pauses.
function afterChange(session: Session, now: boolean, tr: Transaction): void {
  if (session.destroyed || session.pace.ready.failed()) return;
  session.pace.changed = true;
  if (now || session.map.isReading) return requestLayout(session);
  session.pace.readiness.pending(() => {
    writeTrace(session.options.trace, 'settle');
    session.probe.request(tr);
    session.edits.request();
  });
}

/**
 * Readies the canonical state for input: the browser's selection read, unless the view has just
 * read it, and mirrored there.
 */
export function prepare(session: Session, { fromDom = true } = {}): void {
  if (fromDom) readDom(session);
  syncSelection(session);
  // The browser may still span unrelated cells after a drag. Show the canonical selection
  // before releasing it so a second key in the same chord cannot read that range back.
  if (session.cells.held()) showCanonical(session, null, { now: false, scroll: false });
  session.cells.release();
}

/** Takes a transaction of the canonical state as it stands, and shows it on the pages at once. */
export function dispatchCanonical(session: Session, tr: Transaction): void {
  const made = send(session, tr);
  showCanonical(session, chainSteps(tr.before, made), shownBy(made));
}

/** Runs a command on the canonical state, with the projection's selection mirrored there first. */
export function runCommand(session: Session, command: Command): boolean {
  prepare(session);
  // A host can consume a key without editing, for example to keep Enter in a single line.
  return command(session.canonical, (tr) => dispatchCanonical(session, tr));
}

/** A projection edit the browser made: routed to the canonical state, or refused and redrawn. */
function routeInput(session: Session, tr: Transaction): void {
  if (isColumnWidthChange(tr)) {
    const ctr = routeColumnWidth(tr, session);
    return ctr ? dispatchCanonical(session, ctr) : refuse(session);
  }
  session.reveal?.typed();
  syncSelection(session);
  const replacement = routeBodyReplacement(tr, session.canonical);
  if (replacement) return dispatchCanonical(session, replacement);
  const { rules, map } = session;
  const routed = routeDomChange(tr, session);
  if (!routed) return refuse(session);
  // The pages laid out from the canonical document, kept to draw again if it refuses the edit.
  const laidOut = { projection: session.projection, map, shown: session.shown };
  const rejoin = routed.atBreak && !map.isReading;
  session.map = rejoin ? createProjectionMap(routed.projection.doc, rules) : routed.map;
  // The pages now show the routed document, which the canonical state takes next.
  session.shown = routed.canonical.doc;
  // The mirror carries the edit's meta and not its scroll: scrolling to the caret reads its place,
  // a layout, on each typed key. The caret is brought into view on the next frame (`reveal`).
  copyMeta(tr, routed.projection);
  take(session, routed.projection);
  const canonical = session.canonical.doc;
  const made = send(session, routed.canonical);
  // A change the canonical state refused whole, as the edit lock refuses one, leaves the pages as
  // they were laid out, not as the browser's change left them (DOCE-PAGINATION-7.30).
  if (routed.canonical.docChanged && session.canonical.doc === canonical)
    return refuse(Object.assign(session, laidOut));
  showPages(session, session.shown);
  const how = shownBy([tr, ...made]);
  // What the canonical plugins appended, or a change they refused, is mirrored after the edit.
  if (session.canonical.doc !== session.shown) {
    const appended = made[0] === routed.canonical ? made.slice(1) : null;
    return showCanonical(session, appended && chainSteps(session.shown, appended), how);
  }
  afterChange(session, how.now, routed.projection);
}

/**
 * Takes a transaction of the projection's own state: a change of selection or of a plugin's
 * state, or an edit, which is routed to the canonical state.
 */
export function receive(session: Session, tr: Transaction): void {
  // A transaction made on pages the projection no longer holds, as a view still drawing the pages
  // of a document it has since replaced makes, is no edit of them.
  if (tr.before !== session.projection.doc) return;
  quietly(session, () => {
    const own = Boolean(tr.getMeta(PROJECTION_META));
    if (!own && tr.docChanged) return routeInput(session, tr);
    const before = session.projection.selection;
    setProjection(session, session.projection.apply(tr));
    if (!own && !session.projection.selection.eq(before)) syncSelection(session);
  });
}

/** Moves the caret a character across a page break inside a split block; false elsewhere. */
export function moveAcrossBreak(
  session: Session,
  move: { readonly direction: -1 | 1; readonly extend: boolean },
): boolean {
  readDom(session);
  const moved = selectionAcrossBreak(session.projection, session.map, move);
  if (!moved) return false;
  const view = dispatcher(session);
  if (view) view.dispatch(moved);
  else receive(session, moved);
  return true;
}
