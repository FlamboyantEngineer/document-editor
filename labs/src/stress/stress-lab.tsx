// The stress labs' page: a generated document in the document editor with its toolbar, status bar
// and scrolling frame (or a host's chrome besides, `?chrome=host`), proofed by a word-list proofer
// and completed inline, and the time its pages took to settle, first and after the latest edit. A
// size picker builds a larger document.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, type Plugin, type Transaction } from 'prosemirror-state';
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  createInlineCompletionItem,
  DocumentEditor,
  type DocumentEditorHandle,
  type DocumentEditorProps,
  type DocumentLayout,
  DocumentSidePanel,
} from '../../../src/components/index.js';
import { withElementIds } from '../../../src/document/index.js';
import {
  createContents,
  createDocumentEditing,
  createInlineCompletion,
  createProofing,
} from '../../../src/engine/index.js';
import {
  type CommentThread,
  type CompletionAdapter,
  createMemoryHost,
  createWordListProofer,
} from '../../../src/host/index.js';
import {
  BASE_TEMPLATE,
  BASE_TEMPLATE_ID,
  createDocumentSchema,
  type DocumentFile,
  readDocumentFile,
  resolveTemplateFile,
} from '../../../src/model/index.js';
import { isPaginationTransaction } from '../../../src/pagination/index.js';
import { markReadyWhenSettled } from '../lab-ready.js';
import { LAB_FONTS } from '../served-fonts.js';
import { useRemoteTypist, useStressProbe } from './stress-probe.js';

const TEMPLATE = resolveTemplateFile(BASE_TEMPLATE, {
  loadTemplate: (id) => (id === BASE_TEMPLATE_ID ? BASE_TEMPLATE : null),
  baseTemplateId: BASE_TEMPLATE_ID,
});

const PROOFER = createWordListProofer({ corrections: { teh: ['the'], recieve: ['receive'] } });

// A provider that offers the same few words after every pause, so the typing budgets count what
// completion costs each key: asking, the offer drawn, and the next key dismissing it.
const COMPLETER: CompletionAdapter = {
  agent: 'lab-assistant',
  complete: () =>
    Promise.resolve({ ok: true, value: { text: ' as planned.', session: 'lab-completion' } }),
};

// The editor's toolbar with the completion toggle a host that completes adds.
const TOOLBAR = { items: [createInlineCompletionItem()] };

/** A stress lab's document, by the size the reader picks. */
export interface StressLabOptions {
  /** Builds the document of a size. */
  readonly build: (size: number) => DocumentFile;
  /**
   * The sizes the reader can pick, the first shown on load unless the page's `size` query
   * parameter names another; none for a document of one size.
   */
  readonly sizes?: readonly { readonly label: string; readonly value: number }[];
  /** Offers a remote writer typing into the middle of the document. */
  readonly remote?: boolean | undefined;
  /** The comment threads of a size's document, shown in the margin; none for sizes without. */
  readonly threads?: ((size: number) => readonly CommentThread[] | null) | undefined;
  /** More canonical plugins, put before the editing plugins, such as a spike's. */
  readonly plugins?: (() => readonly Plugin[]) | undefined;
  /** More of the editor's own options, such as `find` or `suggesting`. */
  readonly editor?: Partial<DocumentEditorProps> | undefined;
  /** Offers inline completion after each pause; on unless a lab turns it off. */
  readonly completion?: boolean | undefined;
}

// An in-memory host keeping a size's comment threads, or none.
function useReviewHost(threads: StressLabOptions['threads'], size: number) {
  return useMemo(() => {
    // A host's chrome has a comments pane, which lists the size's threads or none.
    const listed = threads?.(size) ?? (HOST_CHROME ? [] : null);
    if (!listed) return null;
    return createMemoryHost({
      person: { id: 'lab', name: 'Lab Writer' },
      people: [{ id: 'reviewer', name: 'Reviewer' }],
      comments: { threads: { scale: [...listed] } },
    });
  }, [threads, size]);
}

// The size shown on load: the one the query names, or the first.
function initialSize(sizes: StressLabOptions['sizes']): number {
  const asked = Number(new URLSearchParams(window.location.search).get('size'));
  return sizes?.find(({ value }) => value === asked)?.value ?? sizes?.[0]?.value ?? 1;
}

// `?rendering=html-canvas` paints each page into a canvas (DOCE-EDITOR-1.9), so the budgets can be
// measured with it.
const RENDERING =
  new URLSearchParams(window.location.search).get('rendering') === 'html-canvas'
    ? 'html-canvas'
    : 'dom';

// `?chrome=host` mounts the chrome a host mounts beside the pages, so the budgets can count what it
// draws per key: the menubar with the find bar, the outline and search panel at the start, and the
// properties, comments and contributors panel at the end. Without it the lab keeps the toolbar and
// status bar alone, the series the typing budgets have measured from the start.
const HOST_CHROME = new URLSearchParams(window.location.search).get('chrome') === 'host';

const HOST_PANELS = {
  start: <DocumentSidePanel position="start" panes={['outline', 'search']} template={TEMPLATE} />,
  end: (
    <DocumentSidePanel
      position="end"
      panes={['properties', 'comments', 'contributors']}
      template={TEMPLATE}
    />
  ),
};

// `?suggest` types as suggestions, so tracked changes can be tried on the stress documents.
const SUGGEST = new URLSearchParams(window.location.search).has('suggest');

// `?compare` shows the document's changes since it was opened as change bars, as a reader reviewing
// changes sees it, so the budgets can be measured with a comparison running.
const COMPARE = new URLSearchParams(window.location.search).has('compare')
  ? ({ previous: 'opened', display: 'bars' } as const)
  : undefined;

function stateOf(
  file: DocumentFile,
  more: StressLabOptions['plugins'],
  completion: boolean,
): EditorState {
  const schema = createDocumentSchema();
  return EditorState.create({
    doc: withElementIds(readDocumentFile(file, schema).doc),
    plugins: [
      ...(more?.() ?? []),
      createContents({ template: () => TEMPLATE }),
      ...(completion ? [createInlineCompletion({ provider: COMPLETER })] : []),
      createProofing({ proofer: PROOFER }),
      ...createDocumentEditing(schema, { template: () => TEMPLATE, author: () => 'lab' }),
    ],
  });
}

// The time the pages took to settle (`whenSettled`): from the start, and from the latest edit.
function useLayoutTimes(handle: RefObject<DocumentEditorHandle | null>) {
  const [times, setTimes] = useState<{
    first: number | null;
    latest: number | null;
    settledAt: number | null;
  }>({ first: null, latest: null, settledAt: null });
  const started = useRef(0);
  useEffect(() => {
    started.current = performance.now();
  }, []);
  const edited = useRef<number | null>(null);
  const onTransaction = (tr: Transaction) => {
    const now = performance.now();
    if (!isPaginationTransaction(tr)) {
      if (tr.docChanged) edited.current = now;
      return;
    }
    const since = edited.current;
    void handle.current?.whenSettled().then(() => {
      const settled = performance.now();
      setTimes((current) =>
        current.first === null
          ? { first: settled - started.current, latest: null, settledAt: settled }
          : { ...current, latest: since === null ? current.latest : settled - since },
      );
    });
  };
  const restart = () => {
    started.current = performance.now();
    edited.current = null;
    setTimes({ first: null, latest: null, settledAt: null });
  };
  return { times, onTransaction, restart };
}

// The pages drawn taller than they are are counted, for the checks that read the stats.
const DEBUG = { overflow: true } as const;

const HOST_PROPS = HOST_CHROME ? { menubar: true, find: 'bar' as const, panels: HOST_PANELS } : {};

const milliseconds = (value: number | null) =>
  value === null ? '…' : `${String(Math.round(value))} ms`;

// The text blocks a node holds, kept by node: a keystroke makes new nodes only along its path, so
// counting again reads that path, not every row of a long table the timings measure.
const counted = new WeakMap<ProseMirrorNode, number>();

function textblocksIn(node: ProseMirrorNode): number {
  const known = counted.get(node);
  if (known !== undefined) return known;
  let count = 0;
  node.forEach((child) => {
    count += child.isTextblock ? 1 : textblocksIn(child);
  });
  counted.set(node, count);
  return count;
}

function StressLab({
  build,
  sizes,
  remote,
  threads,
  plugins,
  editor,
  completion = true,
}: StressLabOptions) {
  const [size, setSize] = useState(() => initialSize(sizes));
  const [state, setState] = useState(() => stateOf(build(size), plugins, completion));
  const [layout, setLayout] = useState<DocumentLayout>('page');
  const review = useReviewHost(threads, size);
  const handle = useRef<DocumentEditorHandle>(null);
  const layoutTimes = useLayoutTimes(handle);
  useStressProbe(handle, layoutTimes.times.settledAt);
  const typist = useRemoteTypist(handle);
  // The host keeps what it gives the editor the same from one state to the next, so the editor's
  // chrome draws only what a state changes (DOCE-EDITOR-1.7).
  const { onTransaction } = layoutTimes;
  const latestTransaction = useRef(onTransaction);
  useLayoutEffect(() => {
    latestTransaction.current = onTransaction;
  });
  const [events] = useState(() => ({
    onTransaction: (tr: Transaction) => latestTransaction.current(tr),
  }));
  const comments = useMemo(
    () => (review?.comments ? { documentId: 'scale', presentation: 'cards' as const } : undefined),
    [review],
  );
  const blocks = useMemo(() => textblocksIn(state.doc), [state.doc]);
  const pick = (value: number) => {
    setSize(value);
    layoutTimes.restart();
    setState(stateOf(build(value), plugins, completion));
  };
  return (
    <>
      <fieldset>
        <legend>View</legend>
        {sizes ? (
          <label>
            Size{' '}
            <select
              name="size"
              value={size}
              onChange={(event) => pick(Number(event.currentTarget.value))}
            >
              {sizes.map(({ label, value }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {(['page', 'web'] as const).map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="layout"
              value={value}
              checked={layout === value}
              onChange={() => setLayout(value)}
            />{' '}
            {value === 'page' ? 'Pages' : 'Web layout'}
          </label>
        ))}
        {remote ? (
          <label>
            <input
              type="checkbox"
              name="remote-typist"
              checked={typist.typing}
              onChange={(event) => typist.setTyping(event.currentTarget.checked)}
            />{' '}
            Remote typist
          </label>
        ) : null}
        <output className="lab-stress-metrics" aria-label="Layout times">
          {blocks} blocks · first layout {milliseconds(layoutTimes.times.first)} · after the latest
          edit {milliseconds(layoutTimes.times.latest)}
        </output>
      </fieldset>
      <DocumentEditor
        state={state}
        onStateChange={setState}
        template={TEMPLATE}
        layout={layout}
        rendering={RENDERING}
        toolbar={completion ? TOOLBAR : undefined}
        isScrollable
        statusBar
        {...HOST_PROPS}
        className="lab-document-editor"
        aria-label="Stress document"
        debug={DEBUG}
        {...editor}
        {...(SUGGEST ? { isSuggesting: true } : {})}
        handleRef={handle}
        events={events}
        compare={COMPARE}
        comments={comments}
        host={{ fonts: LAB_FONTS, comments: review?.comments, identity: review?.identity }}
      />
    </>
  );
}

/** Mounts a stress lab in `#lab-editor`. */
export function mountStressLab(options: StressLabOptions): void {
  const container = document.querySelector('#lab-editor');
  if (!container) return;
  createRoot(container).render(<StressLab {...options} />);
  markReadyWhenSettled();
}
