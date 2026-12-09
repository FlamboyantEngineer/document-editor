import { readdirSync } from 'node:fs';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { clipboardEvent } from '../../test/clipboard-events.js';
import { documentSchema } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { readRegressionDocument, readTemplateFileAt } from '../../test/stored-fixtures.js';
import { createMemoryHost } from '../host/memory-host.js';
import { readDocumentFile, writeDocumentFile } from '../model/index.js';
import { createDocumentSession } from '../session/document-session.js';

installEditorDom();

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

// A view of a regression document's state as a store session opens it, with its templates.
async function sessionView(name: string): Promise<EditorView> {
  const directory = 'test/fixtures/documents/templates';
  const templates = readdirSync(directory).map((file) =>
    readTemplateFileAt(`${directory}/${file}`),
  );
  const host = createMemoryHost({
    documents: [{ id: 'doc', content: readRegressionDocument(name) }],
    templates,
  });
  const session = createDocumentSession({ host, documentId: 'doc', mode: 'store' });
  await session.ready;
  const state = session.document.get()?.state;
  if (!state) throw new Error(`${name} did not open`);
  const view = new EditorView(document.createElement('div'), { state });
  views.push(view);
  return view;
}

// The same numbers for the same seed, so a failing run can be replayed.
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// The positions inside text blocks, where a caret rests.
function caretPositions(doc: ProseMirrorNode): number[] {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) found.push(pos + 1, pos + 1 + node.content.size);
    return !node.isTextblock;
  });
  return found;
}

// Copies random ranges as the browser's copy does and pastes them at random carets.
function pasteAtRandom(view: EditorView, random: () => number, pastes: number): void {
  for (let round = 0; round < pastes; round += 1) {
    const { doc } = view.state;
    const from = Math.floor(random() * doc.content.size);
    const to = Math.min(doc.content.size, from + Math.floor(random() * 400));
    const { dom } = view.serializeForClipboard(doc.slice(from, to, true));
    const carets = caretPositions(doc);
    const caret = carets[Math.floor(random() * carets.length)] ?? 0;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, caret)));
    view.pasteHTML(dom.innerHTML, clipboardEvent('paste'));
    view.state.doc.check();
  }
}

describe('what a paste leaves', () => {
  // The review's seeds left a code block in a source-less embed in these documents.
  it.each(['caption-numbering', 'code-blocks', 'block-numbers', 'table-rich-cells'])(
    'DOCE-EDITING-5.7 DOCE-EMBEDS-2.1 writes and reads back with no problem after pastes in %s',
    async (name) => {
      for (const seed of [1, 3, 4, 5, 7, 11]) {
        const view = await sessionView(name);
        pasteAtRandom(view, seeded(seed * 7919 + name.length), 12);
        const written = writeDocumentFile(view.state.doc);
        const read = readDocumentFile(structuredClone(written), documentSchema, {
          unknown: 'keep',
        });
        expect(read.problems, `${name} seed ${seed}`).toEqual([]);
      }
    },
    60_000,
  );

  it('DOCE-EDITING-5.7 DOCE-EMBEDS-2.1 never wraps content in a node only a host or the template makes', () => {
    const types = Object.values(documentSchema.nodes);
    const wrappers = types.flatMap((holder) =>
      types.flatMap((type) => holder.contentMatch.findWrapping(type) ?? []),
    );
    const made = new Set(['embed', 'script_block', 'dynamic_template', 'template_variable']);
    expect(wrappers.filter((wrapper) => made.has(wrapper.name))).toEqual([]);
    expect(documentSchema.nodes.embed?.hasRequiredAttrs()).toBe(true);
  });
});
