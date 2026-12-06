// Script blocks: scripts the host runs, each block showing the content its script produced last.
// Scripts run only when asked, never as a document opens. Running takes every script, or the ones
// asked for, in document order, one at a time, and puts what they produced in as one change the
// writer can undo; one run at a time, a second refused while one is in flight. A block whose
// script or inputs changed meanwhile keeps its output, as do all of them when the view stopped
// being editable or took another document, and an output whose content is the same, its element
// ids aside, is left alone, its records too. An output's elements take ids made from the block's
// id and their place, so a rerun gives the same ids. The output is the script's: the writer cannot
// edit it.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import {
  type Command,
  type EditorState,
  NodeSelection,
  Plugin,
  type Transaction,
} from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { hostResult } from '../host/host-result.js';
import type { ScriptRunnerAdapter, ScriptRunPurpose } from '../host/index.js';
import { type DocumentFile, writeDocumentFile } from '../model/index.js';
import { changedNodes } from '../utils/changed-ranges.js';
import { isWritersChange } from './edit-lock.js';
import {
  listScriptBlocks,
  putScriptOutputs,
  readScriptOutput,
  sameOutputContent,
  type ScriptBlockAt,
  type ScriptOutput,
} from './script-output.js';
import { currentScriptOutputs, findStaleScripts } from './script-staleness.js';
import {
  afterRun,
  EMPTY_SCRIPTS_STATE,
  isScriptsMeta,
  scriptDecorations,
  scriptsKey,
  type ScriptsMeta,
  type ScriptsState,
  scriptsState,
} from './script-state.js';
import { suggestionsKey } from './suggestions.js';
import { newBlockRange } from './tables.js';

/** The script block selected or holding the selection, or null. */
export function scriptBlockAt(state: EditorState): { node: ProseMirrorNode; pos: number } | null {
  const { selection } = state;
  if (selection instanceof NodeSelection && selection.node.type.name === 'script_block') {
    return { node: selection.node, pos: selection.from };
  }
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'script_block') {
      return { node: $from.node(depth), pos: $from.before(depth) };
    }
  }
  return null;
}

/** Inserts a script block with a script where a new block goes, selected; it shows nothing yet. */
export function insertScriptBlock(script: string): Command {
  return (state, dispatch) => {
    const type = state.schema.nodes.script_block;
    const range = newBlockRange(state);
    if (!type || !range) return false;
    if (dispatch) {
      const tr = state.tr.replaceWith(range.from, range.to, type.create({ script }));
      tr.setSelection(NodeSelection.create(tr.doc, range.from));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Sets the script of the script block at the selection. */
export function setScriptSource(script: string): Command {
  return (state, dispatch) => {
    const found = scriptBlockAt(state);
    if (!found || found.node.attrs.script === script) return false;
    dispatch?.(state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, script }));
    return true;
  };
}

// The output change clears stale status only when the view accepts it.
function outputTransaction(
  state: EditorState,
  outputs: ReadonlyMap<string, ScriptOutput>,
  renderedAt: string,
) {
  const tr = state.tr;
  const current = putScriptOutputs(tr, listScriptBlocks(state.doc), { outputs, renderedAt });
  const meta: ScriptsMeta = { outputs: current };
  return tr.setMeta(scriptsKey, meta).setMeta(suggestionsKey, 'script');
}

/** The outputs a run produced, by block id, put in as one change. */
export function applyScriptOutputs(
  outputs: ReadonlyMap<string, ScriptOutput>,
  renderedAt: string,
): Command {
  return (state, dispatch) => {
    const tr = outputTransaction(state, outputs, renderedAt);
    if (!tr.docChanged) return false;
    dispatch?.(tr);
    return true;
  };
}

/** The error `runScripts` rejects with while another run of the view's scripts is in flight. */
export interface ScriptsBusyError extends Error {
  name: 'ScriptsBusyError';
}

/** Whether an error is a run refused because another was in flight (`ScriptsBusyError`). */
export function isScriptsBusyError(error: unknown): error is ScriptsBusyError {
  return error instanceof Error && error.name === 'ScriptsBusyError';
}

const busyError = (): ScriptsBusyError =>
  Object.assign(new Error('Scripts are already running'), { name: 'ScriptsBusyError' as const });

/** How `runScripts` runs: the blocks, why, the signal that stops it, and the time it is. */
export interface ScriptRunOptions {
  /** The blocks to run, by element id; every one when left out. */
  ids?: readonly string[] | undefined;
  /** Why the scripts run, which the runner is told. Defaults to `run`. */
  purpose?: ScriptRunPurpose | undefined;
  /** Stops the run, which then puts nothing in and rejects with the signal's reason. */
  signal?: AbortSignal | undefined;
  now?: (() => Date) | undefined;
}

type Produced =
  | { readonly ok: true; readonly output: ScriptOutput }
  | { readonly ok: false; readonly message: string };

const failure = (message: string): Produced => ({ ok: false, message });

// The document as stored, written once for each document a run sees rather than once per block,
// since writing a long document costs tens of milliseconds.
function storedDocuments(): (doc: ProseMirrorNode) => DocumentFile {
  let written: { doc: ProseMirrorNode; file: DocumentFile } | null = null;
  return (doc) => {
    if (written?.doc !== doc) written = { doc, file: writeDocumentFile(doc) };
    return written.file;
  };
}

// Runs a block's script and reads what it produced. An output the schema cannot read fails like a
// script the host could not run: it is the script's fault, not a reason to stop the run.
async function produce(
  view: EditorView,
  {
    runner,
    block,
    options,
    canRun,
    stored,
  }: {
    runner: ScriptRunnerAdapter;
    block: ScriptBlockAt;
    options: ScriptRunOptions;
    canRun: () => boolean;
    stored: (doc: ProseMirrorNode) => DocumentFile;
  },
): Promise<Produced | null> {
  const { purpose = 'run', signal } = options;
  const script = String(block.node.attrs.script ?? '');
  try {
    // The key of the inputs the script reads, asked as it starts, to tell later whether they moved.
    const request = {
      blockId: block.id,
      source: script,
      document: stored(view.state.doc),
    };
    const { inputsKey } = runner;
    const key = inputsKey && (await hostResult(() => inputsKey.call(runner, request, { signal })));
    signal?.throwIfAborted();
    if (!canRun()) return null;
    const inputs = key?.ok ? key.value : undefined;
    const result = await hostResult(() => runner.run({ ...request, purpose }, { signal }));
    if (!result.ok) return failure(result.error.message ?? '');
    const { content, provenance, signatures } = result.value;
    const read = readScriptOutput(content, block.node);
    return { ok: true, output: { script, content: read, provenance, signatures, inputs } };
  } catch (error) {
    signal?.throwIfAborted();
    return failure(error instanceof Error ? error.message : '');
  }
}

// Whether the run's answers may still go in: the view is editable and shows the document the run
// started on. Each run has a distinct set even when its block ids match another document's.
const mayPutIn = (view: EditorView, run: ReadonlySet<string>) =>
  !view.isDestroyed && view.editable && scriptsState(view.state).running === run;

// Verify the run and publish its outputs in the same turn as the final document check.
async function publishRun(
  view: EditorView,
  run: ReadonlySet<string>,
  {
    runner,
    outputs,
    failed,
    signal,
    now,
  }: {
    runner: ScriptRunnerAdapter;
    outputs: Map<string, ScriptOutput>;
    failed: Map<string, string>;
    signal?: AbortSignal | undefined;
    now: () => Date;
  },
): Promise<void> {
  while (mayPutIn(view, run)) {
    const doc = view.state.doc;
    const checkFailures = new Map<string, string>();
    const kept = await currentScriptOutputs(doc, outputs, {
      runner,
      failed: checkFailures,
      signal,
    });
    signal?.throwIfAborted();
    if (!mayPutIn(view, run)) break;
    // A key describes its input snapshot. Recheck edits made while the host answered.
    if (runner.inputsKey && view.state.doc !== doc) continue;
    for (const [id, message] of checkFailures) failed.set(id, message);
    const tr = outputTransaction(view.state, kept, now().toISOString());
    if (tr.docChanged || scriptsState(view.state).stale.size) view.dispatch(tr);
    return;
  }
}

/**
 * Runs the scripts of the view's document, or the ones with the ids given, one at a time in
 * document order, then puts what they produced in as one change; resolves with the ids that
 * failed: a script the host could not run, or an output the document cannot read. While another
 * run is in flight it runs nothing and rejects with a `ScriptsBusyError`. An answer whose inputs
 * changed while the run went on, by the runner's inputs key, is dropped, and so are all of them
 * when the view is no longer editable or shows another document. Once the signal aborts, it stops,
 * puts nothing in and rejects with the signal's reason.
 */
export async function runScripts(
  view: EditorView,
  runner: ScriptRunnerAdapter,
  options: ScriptRunOptions = {},
): Promise<string[]> {
  const { ids, signal, now = () => new Date() } = options;
  if (scriptsState(view.state).running.size > 0) throw busyError();
  const wanted = listScriptBlocks(view.state.doc).filter((block) => !ids || ids.includes(block.id));
  const run = new Set(wanted.map((block) => block.id));
  const outputs = new Map<string, ScriptOutput>();
  const failed = new Map<string, string>();
  const tell = (meta: ScriptsMeta) => {
    if (!view.isDestroyed)
      view.dispatch(view.state.tr.setMeta(scriptsKey, meta).setMeta('addToHistory', false));
  };
  // A view without the scripts plugin can still ask its runner while it shows the original document.
  const unbound = scriptsKey.getState(view.state) === undefined ? view.state.doc : null;
  const canRun = () =>
    mayPutIn(view, run) || (unbound === view.state.doc && !view.isDestroyed && view.editable);
  tell({ started: run });
  const stored = storedDocuments();
  try {
    signal?.throwIfAborted();
    for (const block of wanted) {
      if (!canRun()) break;
      const produced = await produce(view, { runner, block, options, canRun, stored });
      signal?.throwIfAborted();
      if (!produced) break;
      if (produced.ok) outputs.set(block.id, produced.output);
      else failed.set(block.id, produced.message);
    }
    await publishRun(view, run, { runner, outputs, failed, signal, now });
  } finally {
    // Whatever stopped the run, its blocks no longer show as running.
    tell({ ended: run, failed });
  }
  return [...failed.keys()];
}

const staleChecks = new WeakMap<EditorView, object>();

/**
 * Asks the runner which outputs of the view's document are stale (`findStaleScripts`) and marks
 * them so; resolves with their ids.
 */
export async function checkStaleScripts(
  view: EditorView,
  runner: ScriptRunnerAdapter,
  { signal }: { signal?: AbortSignal | undefined } = {},
): Promise<string[]> {
  const { doc } = view.state;
  const check = {};
  staleChecks.set(view, check);
  const stale = await findStaleScripts(doc, runner, { document: writeDocumentFile(doc), signal });
  if (!view.isDestroyed && view.state.doc === doc && staleChecks.get(view) === check) {
    const meta: ScriptsMeta = { stale };
    view.dispatch(view.state.tr.setMeta(scriptsKey, meta).setMeta('addToHistory', false));
  }
  return stale;
}

// Whether a writer's change edits what a script block's output holds, rather than adding, moving
// or deleting whole blocks, changing their script or giving their elements ids: a block still there
// after the change whose output holds something else, by its nodes, text, marks or attributes.
function editsOutput(tr: Transaction): boolean {
  let edited = false;
  const back = tr.mapping.invert();
  // Only a block the change reaches can hold what it edits.
  changedNodes(tr.doc, [tr], (after, pos) => {
    if (edited) return false;
    if (after.type.name !== 'script_block') return !after.isTextblock;
    const mapped = back.mapResult(pos, 1);
    const node = mapped.deletedAfter ? null : tr.before.nodeAt(mapped.pos);
    edited = node?.type === after.type && !sameOutputContent(node.content, after.content);
    return false;
  });
  return edited;
}

/**
 * Keeps the scripts' state, marking each block running, failed, stale or empty
 * (`data-script-state`), refuses the writer's changes inside an output and, when the runner gives
 * inputs keys, finds the stale ones once the view opens. It runs no script itself.
 */
export function createScripts({
  runner,
}: { runner?: ScriptRunnerAdapter | undefined } = {}): Plugin<ScriptsState> {
  return new Plugin<ScriptsState>({
    key: scriptsKey,
    state: {
      init: () => EMPTY_SCRIPTS_STATE,
      apply: (tr, value) => {
        const meta: unknown = tr.getMeta(scriptsKey);
        return afterRun(value, isScriptsMeta(meta) ? meta : undefined);
      },
    },
    // The writer's own changes may not edit an output; a run's, an undo's and a redo's may.
    filterTransaction: (tr) =>
      !isWritersChange(tr) ||
      Boolean(tr.getMeta(scriptsKey) || tr.getMeta('history$')) ||
      !editsOutput(tr),
    view(view) {
      if (runner?.inputsKey) void checkStaleScripts(view, runner).catch(() => undefined);
      return {};
    },
    props: { decorations: scriptDecorations },
  });
}
