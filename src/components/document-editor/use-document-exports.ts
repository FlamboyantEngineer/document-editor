// The host's exports as File > Export runs them, and its print as File > Print and the `print` key
// run it: each one at most once at a time, given the document as stored and its print snapshot once
// the pages are ready, the reader told through the host's feedback when an export starts and how it
// ends, and when a print fails. Hiding the editor with an Activity or unmounting it aborts every
// active run.

import type { EditorView } from 'prosemirror-view';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { getShortcuts, isShortcutPress } from '../../engine/index.js';
import { hostResult } from '../../host/host-result.js';
import type {
  DocumentExport,
  ExportRequest,
  FeedbackAdapter,
  HostError,
} from '../../host/index.js';
import { writeDocumentFile } from '../../model/index.js';
import type { DocumentEditorProps } from './document-editor.js';
import { DEFAULT_EDITOR_LABELS, type DocumentEditorLabels } from './editor-labels.js';
import { captureEditorSnapshot, type SnapshotDrawing } from './editor-snapshots.js';
import type { LayoutProgress } from './layout-progress.js';

/** An export File > Export offers. */
interface ExportEntry {
  readonly id: string;
  readonly label: string;
  /** Whether it is running, so it cannot run again until it ends. */
  readonly isRunning: boolean;
}

/** The exports File > Export offers, and running one. */
export interface DocumentExports {
  readonly entries: readonly ExportEntry[];
  /** Runs an export by its id, unless it is running; the labels word the feedback. */
  run(id: string, labels: DocumentEditorLabels): void;
  /** The host's print, which File > Print and the `print` key run; null without one. */
  readonly print: DocumentPrint | null;
}

/** The host's print, as File > Print and the `print` key run it. */
interface DocumentPrint {
  /** Whether it is running, so it cannot run again until it ends. */
  readonly isRunning: boolean;
  /** Prints, unless printing already; the labels word a failure. */
  run(labels: DocumentEditorLabels): void;
}

// The key a print runs under, which no export's id can take.
const PRINT_RUN = Symbol('print');

/** What an export runs on, read when it starts. */
interface ExportSources {
  readonly props: DocumentEditorProps;
  readonly view: EditorView | null;
  readonly progress: LayoutProgress;
}

// The request an export is given: the document as the editor shows it now, with the template it
// pins, and its snapshot.
function exportRequest(
  { props, view, progress }: ExportSources,
  signal: AbortSignal,
  drawing: RefObject<SnapshotDrawing | null>,
): ExportRequest {
  const references = props.host?.references;
  return {
    content: writeDocumentFile(props.state.doc, { template: props.templatePin ?? null }),
    snapshot: (options) =>
      hostResult(async () => {
        if (!view) return { ok: false, error: { kind: 'unavailable' } };
        const html = await captureEditorSnapshot(
          view,
          { drawing, layout: progress, references, signal },
          options,
        );
        return { ok: true, value: html };
      }),
  };
}

// What the reader is told as a run goes: an export's start, end and failure, a print's failure.
interface RunNotices {
  readonly started?: string | undefined;
  readonly done?: string | undefined;
  readonly failed: (error: HostError) => string;
}

// Runs an export or a print, telling the reader through the host's feedback what `notices` words.
async function runExport(
  entry: DocumentExport,
  request: ExportRequest,
  {
    feedback,
    notices,
    signal,
  }: { feedback: FeedbackAdapter | undefined; notices: RunNotices; signal: AbortSignal },
) {
  if (notices.started) feedback?.notify({ tone: 'info', text: notices.started });
  const result = await hostResult(() => entry.run(request, { signal }));
  if (signal.aborted) return;
  if (!result.ok) feedback?.notify({ tone: 'error', text: notices.failed(result.error) });
  else if (notices.done) feedback?.notify({ tone: 'success', text: notices.done });
}

// What the reader is told as an export runs.
const exportNotices = (labels: DocumentEditorLabels, label: string): RunNotices => ({
  started: labels.exportStarted(label),
  done: labels.exportDone(label),
  failed: (error) => labels.exportFailed(label, error),
});

/**
 * The host's exports for File > Export and its print for File > Print, from its `exports` adapter;
 * none without it.
 */
export function useDocumentExports(
  props: DocumentEditorProps,
  view: EditorView | null,
  { progress, drawing }: { progress: LayoutProgress; drawing: RefObject<SnapshotDrawing | null> },
): DocumentExports {
  type RunKey = string | typeof PRINT_RUN;
  const [running, setRunning] = useState<ReadonlySet<RunKey>>(() => new Set());
  // Read when a run starts: an export runs on the editor as it is then.
  const sources = useRef<ExportSources>({ props, view, progress });
  const started = useRef(new Map<RunKey, AbortController>());
  useEffect(() => {
    sources.current = { props, view, progress };
  }, [props, view, progress]);
  useEffect(() => {
    const active = started.current;
    return () => {
      if (active.size === 0) return;
      const controllers = [...active.values()];
      active.clear();
      // Activity hides the editor by cleaning up effects while preserving its state.
      setRunning(new Set());
      for (const controller of controllers) controller.abort();
    };
  }, []);
  const exports = props.host?.exports;
  return useMemo(() => {
    const done = (key: RunKey, controller: AbortController) => {
      if (started.current.get(key) !== controller) return;
      started.current.delete(key);
      setRunning((current) => new Set([...current].filter((each) => each !== key)));
    };
    const start = (key: RunKey, entry: DocumentExport, notices: RunNotices) => {
      // The guard holds from the click itself, before the running state renders.
      if (started.current.has(key)) return;
      const controller = new AbortController();
      const request = exportRequest(sources.current, controller.signal, drawing);
      const feedback = sources.current.props.host?.feedback;
      started.current.set(key, controller);
      setRunning((current) => new Set([...current, key]));
      const finish = () => done(key, controller);
      const run = { feedback, notices, signal: controller.signal };
      void runExport(entry, request, run).then(finish, finish);
    };
    const print = exports?.print;
    return {
      entries: (exports?.entries ?? []).map(({ id, label }) => ({
        id,
        label,
        isRunning: running.has(id),
      })),
      run: (id, labels) => {
        const entry = exports?.entries.find((each) => each.id === id);
        if (entry) start(id, entry, exportNotices(labels, entry.label));
      },
      print: print
        ? {
            isRunning: running.has(PRINT_RUN),
            run: (labels) => start(PRINT_RUN, print, { failed: labels.printFailed }),
          }
        : null,
    };
  }, [drawing, exports, running]);
}

/**
 * The `print` shortcut (Mod-P) anywhere in the editor, its chrome included, runs the host's print in
 * place of the browser's print of the whole page; without a host print, or with the key unbound,
 * the browser prints as before.
 */
export function usePrintShortcut(
  root: RefObject<HTMLElement | null>,
  print: DocumentPrint | null,
  { labels, state }: Pick<DocumentEditorProps, 'labels' | 'state'>,
) {
  const shortcuts = getShortcuts(state);
  // Read when the key is pressed, so a host's labels written anew with each render bind nothing.
  const given = useRef(labels);
  useEffect(() => {
    given.current = labels;
  }, [labels]);
  useEffect(() => {
    const element = root.current;
    if (!element || !print) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShortcutPress(shortcuts, 'print', event)) return;
      event.preventDefault();
      print.run({ ...DEFAULT_EDITOR_LABELS, ...given.current });
    };
    element.addEventListener('keydown', onKeyDown);
    return () => element.removeEventListener('keydown', onKeyDown);
  }, [root, print, shortcuts]);
}
