// What a writer types, pastes and drags, beside the offered actions of the command sweep, and the
// places in other writers' pending suggestions it runs them at (DOCE-COLLAB-7.9). The documents
// with pending suggestions it runs on are the regression documents with another writer's
// suggestions made in them.

import { toggleMark } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import { dropPoint } from 'prosemirror-transform';
import { EditorView } from 'prosemirror-view';
import { contentStart } from '../src/engine/document-sections.js';
import { writeDocumentFile } from '../src/model/format/document-format-write.js';
import type { DocumentFile } from '../src/model/index.js';
import { requireDefined } from '../src/utils/value-guards.js';
import { clipboardEvent } from './clipboard-events.js';
import { documentSchema } from './document-markup.js';
import { type GuardedWriter, guardedWritersOn, type WriterRights } from './guarded-writers.js';

/** A thing a writer does at a place, by its name. */
export interface InputAction {
  readonly id: string;
  readonly run: () => void;
}

/** A place in a document, by its name. */
export interface SweepPlace {
  readonly name: string;
  readonly select: (writer: GuardedWriter) => void;
}

// What a writer pastes, as the browser hands it over as HTML.
const PASTED_HTML = {
  'paste words': '<span>pasted <b>bold</b> words</span>',
  'paste two paragraphs': '<p>First pasted.</p><p>Second pasted.</p>',
  'paste a heading and a list': '<h2>Pasted heading</h2><ul><li>one</li><li>two</li></ul>',
  'paste a table': '<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>',
  'paste a link': '<p>See <a href="https://example.test/x">the link</a></p>',
  'paste a code block': '<pre><code>let a = 1;\nlet b = 2;</code></pre>',
} as const satisfies Readonly<Record<string, string>>;

// Runs `act` on an editor view of the writer's state, which commits through their dispatch body,
// with the view's own paste handling, then takes the view away.
function inView(writer: GuardedWriter, act: (view: EditorView) => void): void {
  const view: EditorView = new EditorView(document.createElement('div'), {
    state: writer.state,
    dispatchTransaction: (tr) => {
      writer.dispatch(tr);
      view.updateState(writer.state);
    },
  });
  try {
    act(view);
  } finally {
    view.destroy();
  }
}

// Pastes what the writer has selected back over it, as copy and paste in place does.
function pasteOwnSelection(view: EditorView): void {
  const { dom, text } = view.serializeForClipboard(view.state.selection.content());
  if (dom.innerHTML) view.pasteHTML(dom.innerHTML, clipboardEvent());
  else view.pasteText(text, clipboardEvent());
}

// Drags the writer's selection to the start of the document, as the view's drop does.
// A drop of the selection at the start of the document: at position 1, before the first page, as
// the sweeps of a fresh document have always run it; or, with `inContent`, where the slice fits at
// the start of the first section's content, as a drop there finds it. A sweep after a move drops
// there, since a block before the first page is a place the moves' records do not hold.
function dropAtStart(writer: GuardedWriter, inContent: boolean): void {
  const slice = writer.state.selection.content();
  const tr = writer.state.tr.deleteSelection();
  const start = tr.mapping.map(inContent ? contentStart(writer.state.doc.child(0), 0) : 1);
  const at = inContent ? (dropPoint(tr.doc, start, slice) ?? start) : start;
  tr.replaceRange(at, at, slice);
  writer.dispatch(tr.setMeta('uiEvent', 'drop'));
}

/** What a writer types, pastes, cuts and drags where their selection is. */
export function inputActions(
  writer: GuardedWriter,
  { dropInContent = false }: { dropInContent?: boolean } = {},
): InputAction[] {
  const typed = ['x', 'word ', '1. ', '# ', '$x$', '``` ', '---'].map((text): InputAction => ({
    id: `type ${text}`,
    run: () => writer.typeWithRules(text),
  }));
  const pasted = Object.entries(PASTED_HTML).map(([id, html]): InputAction => ({
    id,
    run: () => inView(writer, (view) => view.pasteHTML(html, clipboardEvent())),
  }));
  return [
    ...typed,
    ...pasted,
    {
      id: 'paste lines of text',
      run: () => inView(writer, (view) => view.pasteText('one\ntwo\n\nthree', clipboardEvent())),
    },
    { id: 'copy and paste in place', run: () => inView(writer, pasteOwnSelection) },
    {
      id: 'cut',
      run: () => writer.dispatch(writer.state.tr.deleteSelection().setMeta('uiEvent', 'cut')),
    },
    { id: 'drag to the start', run: () => dropAtStart(writer, dropInContent) },
  ];
}

const PENDING = new Set(['insertion', 'deletion', 'format_change']);

// The places in a run of text that holds a pending suggestion, and at its end.
function runPlaces(path: string, mark: string, from: number, to: number): SweepPlace[] {
  const at = `${mark} in ${path}`;
  return [
    { name: `range in ${at}`, select: (writer) => writer.select(from, Math.min(to, from + 2)) },
    { name: `whole ${at}`, select: (writer) => writer.select(from, to) },
    { name: `caret at the end of ${at}`, select: (writer) => writer.select(to) },
  ];
}

// The places in a block a pending split or join made.
function splitPlaces(path: string, kind: string, pos: number, node: Node): SweepPlace[] {
  const at = `${kind} block ${path}`;
  const end = pos + 1 + node.content.size;
  return [
    { name: `range in ${at}`, select: (writer) => writer.select(pos + 1, pos + 3) },
    { name: `start of ${at}`, select: (writer) => writer.select(pos + 1) },
    { name: `end of ${at}`, select: (writer) => writer.select(end) },
  ];
}

/** One place of each kind in and at the pending suggestions of a document, named by `pathOf`. */
export function suggestionPlacesOf(
  doc: Node,
  pathOf: (pos: number, node: Node) => string,
): SweepPlace[] {
  const places: SweepPlace[] = [];
  doc.descendants((node, pos) => {
    const path = pathOf(pos, node);
    if (node.isText)
      for (const mark of node.marks)
        if (PENDING.has(mark.type.name))
          places.push(...runPlaces(path, mark.type.name, pos, pos + node.nodeSize));
    const kind = String(node.attrs.suggestionSplitKind ?? '');
    if (node.isTextblock && kind && node.content.size > 3)
      places.push(...splitPlaces(path, kind, pos, node));
    return true;
  });
  return places;
}

const DECIDER: WriterRights = { edit: true, suggest: true, comment: true, decide: true };

// The suggestions made in the `index`th long text block from the end: a split, a deletion, typed
// words, bold and a join, in turn.
function suggestIn(writer: GuardedWriter, pos: number, index: number): void {
  const kind = index % 5;
  if (kind === 0) {
    writer.select(pos + 5);
    writer.key('Enter');
  } else if (kind === 1) {
    writer.select(pos + 3, pos + 7);
    writer.key('Delete');
  } else if (kind === 2) {
    writer.select(pos + 4);
    writer.type('new ');
  } else if (kind === 3) {
    writer.select(pos + 2, pos + 8);
    writer.run(toggleMark(requireDefined(documentSchema.marks.strong, 'strong')));
  } else {
    writer.select(pos + 1);
    writer.key('Backspace');
  }
}

/**
 * `file` as it is stored after another writer suggested a split, a deletion, typed words, bold
 * and a join in turn in each of its long text blocks, from its end.
 */
export function withPendingSuggestions(file: DocumentFile): DocumentFile {
  const room = guardedWritersOn(file, {
    suggester: { ...DECIDER, suggesting: true },
    owner: DECIDER,
  });
  room.sync();
  const writer = room.writers.suggester;
  const blocks: number[] = [];
  writer.state.doc.descendants((node, pos) => {
    if (node.isTextblock && node.content.size > 10 && node.type.name !== 'math_display')
      blocks.push(pos);
    return true;
  });
  for (const [index, pos] of blocks.reverse().entries()) {
    suggestIn(writer, pos, index);
    room.sync();
  }
  return writeDocumentFile(writer.state.doc, { template: file.template ?? null });
}
