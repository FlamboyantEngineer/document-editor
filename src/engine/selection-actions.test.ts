import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import type {
  HostCallOptions,
  SelectionActionAnswer,
  SelectionActionRequest,
  SelectionActionsAdapter,
} from '../host/index.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { listCommentAnchors } from './comments.js';
import { createDocumentEditing } from './document-editing.js';
import {
  createSelectionActionEdits,
  listSelectionPassages,
  runSelectionAction,
} from './selection-actions.js';
import { acceptAllSuggestions, listSuggestions } from './suggestion-decisions.js';

const paragraph = (id: string, value: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text: value }],
});

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

// A view of two paragraphs with the text from `start` in the first to `end` in the second
// selected, by text offsets.
function viewOf(start: number, end: number) {
  const doc = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        { name: null, content: [paragraph('a1a1a1a1', 'One two'), paragraph('b2b2b2b2', 'Three')] },
      ],
    },
    documentSchema,
  ).doc;
  const starts: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) starts.push(pos + 1);
  });
  const [first = 0, second = 0] = starts;
  const state = EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
  const selection = TextSelection.create(doc, first + start, second + end);
  const view = new EditorView(document.createElement('div'), {
    state: state.apply(state.tr.setSelection(selection)),
  });
  views.push(view);
  return view;
}

const textOf = (state: EditorState) => state.doc.textBetween(0, state.doc.content.size, '|');

// A provider answering with `answer` and keeping what it was asked.
function provider(answer: SelectionActionAnswer, asked: SelectionActionRequest[] = []) {
  const adapter: SelectionActionsAdapter = {
    agent: 'agent-1',
    run: (request) => {
      asked.push(request);
      return Promise.resolve({ ok: true, value: answer });
    },
  };
  return adapter;
}

describe('actions on the selected text', () => {
  it('DOCE-AUTOMATION-5.1 sends a rectangular cell selection in document order', () => {
    const cells = ['Cell A', 'Cell B', 'Cell C', 'Cell D'].map((name, i) => ({
      type: 'tableCell',
      content: [paragraph('abcd000' + String(i), name)],
    }));
    const doc = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              {
                type: 'table',
                content: [
                  { type: 'tableRow', content: cells.slice(0, 2) },
                  { type: 'tableRow', content: cells.slice(2) },
                ],
              },
            ],
          },
        ],
      },
      documentSchema,
    ).doc;
    const positions: number[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name === 'table_cell') positions.push(pos);
    });
    const state = EditorState.create({
      doc,
      selection: CellSelection.create(doc, positions[0] ?? -1, positions[3] ?? -1),
    });
    expect(listSelectionPassages(state).map((passage) => passage.text)).toEqual([
      'Cell A',
      'Cell B',
      'Cell C',
      'Cell D',
    ]);
  });

  it('DOCE-AUTOMATION-5.1 reads the selection as passages of element text', () => {
    const view = viewOf(4, 3);
    expect(listSelectionPassages(view.state)).toEqual([
      { elementId: 'a1a1a1a1', from: 4, to: 7, text: 'two', blockType: 'paragraph' },
      { elementId: 'b2b2b2b2', from: 0, to: 3, text: 'Thr', blockType: 'paragraph' },
    ]);
    const caret = view.state.apply(
      view.state.tr.setSelection(TextSelection.atStart(view.state.doc)),
    );
    expect(listSelectionPassages(caret)).toEqual([
      { elementId: 'a1a1a1a1', from: 0, to: 7, text: 'One two', blockType: 'paragraph' },
    ]);
  });

  it('DOCE-AUTOMATION-5.2 DOCE-HOST-1.25 records the replacements as the agent’s suggestions and opens its comments', async () => {
    const view = viewOf(0, 5);
    const asked: SelectionActionRequest[] = [];
    const adapter = provider(
      {
        replacements: [
          { elementId: 'a1a1a1a1', from: 0, to: 3, text: 'Uno' },
          { elementId: 'a1a1a1a1', from: 4, to: 7, text: 'dos' },
        ],
        comments: [{ elementId: 'b2b2b2b2', from: 0, to: 5, text: 'Spell it out?' }],
        session: 's1',
      },
      asked,
    );
    const result = await runSelectionAction(view, adapter, {
      action: 'translate',
      instruction: 'Into Spanish',
    });
    expect(asked.map(({ action, instruction }) => [action, instruction])).toEqual([
      ['translate', 'Into Spanish'],
    ]);
    expect(result.ok && result.value.threads.map(({ quote, text }) => [quote, text])).toEqual([
      ['Three', 'Spell it out?'],
    ]);
    const authors = new Set(listSuggestions(view.state.doc).map((each) => each.author));
    expect([...authors]).toEqual(['agent-1']);
    acceptAllSuggestions(view.state, view.dispatch);
    expect(textOf(view.state)).toBe('Uno dos|Three');
  });

  it('DOCE-AUTOMATION-5.2 writes directly when asked to', async () => {
    const view = viewOf(0, 0);
    const adapter = provider({
      replacements: [{ elementId: 'a1a1a1a1', from: 0, to: 7, text: 'Hi' }],
    });
    const result = await runSelectionAction(view, adapter, { action: 'shorten', mode: 'direct' });
    expect(result.ok).toBe(true);
    expect(textOf(view.state)).toBe('Hi|Three');
    expect(listSuggestions(view.state.doc)).toEqual([]);
  });

  it.each(['insertion', 'repeated', 'removed', 'unrelated'])(
    'DOCE-AUTOMATION-5.3 validates the whole affected passage (%s)',
    async (change) => {
      const view = viewOf(0, 5);
      const from = view.state.selection.from;
      const at = change === 'insertion' ? 3 : 0;
      const replacement = { elementId: 'a1a1a1a1', from: at, to: 3, text: '!' };
      const promise = runSelectionAction(view, provider({ replacements: [replacement] }), {
        action: 'translate',
        mode: 'direct',
      });
      if (change === 'insertion')
        view.dispatch(view.state.tr.insertText('Brand new', from, from + 7));
      if (change === 'repeated') view.dispatch(view.state.tr.insertText('One new ', from));
      if (change === 'removed') view.dispatch(view.state.tr.delete(from - 1, from + 8));
      if (change === 'unrelated')
        view.dispatch(view.state.tr.insertText('Four ', view.state.selection.to));
      const before = view.state.doc;
      const result = await promise;
      if (change === 'unrelated') {
        expect(result.ok).toBe(true);
        expect(textOf(view.state)).toBe('! two|ThreeFour ');
      } else {
        expect(result).toMatchObject({
          ok: false,
          error: { kind: 'refused', cause: { kind: 'stale' } },
        });
        expect(view.state.doc).toBe(before);
      }
    },
  );

  it('DOCE-AUTOMATION-1.6 rejects a batch that loses a comment to a later replacement', async () => {
    const view = viewOf(0, 0);
    const at = { elementId: 'a1a1a1a1', from: 0, to: 3 };
    const adapter = provider({
      comments: [{ ...at, text: 'Why?' }],
      replacements: [{ ...at, text: 'Three' }],
    });
    const result = await runSelectionAction(view, adapter, { action: 'edit', mode: 'direct' });
    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'refused', cause: { kind: 'invalid', index: 0 } },
    });
    expect(textOf(view.state)).toBe('One two|Three');
    expect(listCommentAnchors(view.state.doc)).toHaveLength(0);
  });

  it.each(['direct', 'suggest'] as const)(
    'DOCE-AUTOMATION-1.6 keeps surviving overlapping anchors (%s)',
    async (mode) => {
      const view = viewOf(0, 0);
      const at = { elementId: 'a1a1a1a1', from: 0, to: 3 };
      const adapter = provider({
        comments: [
          { ...at, to: 6, text: 'Why?' },
          { ...at, from: 3, to: 7, text: 'Which?' },
        ],
        replacements: [{ ...at, text: 'Three' }],
      });
      const result = await runSelectionAction(view, adapter, { action: 'edit', mode });
      expect(result.ok && result.value.threads).toHaveLength(2);
      expect(new Set(listCommentAnchors(view.state.doc).map(({ thread }) => thread)).size).toBe(2);
    },
  );

  it('DOCE-AUTOMATION-5.2 consumes a receipt before its callback moves the selection', async () => {
    const view = viewOf(0, 0);
    const comments = [{ elementId: 'a1a1a1a1', from: 0, to: 3, text: 'Why?' }];
    const onCommit = vi.fn().mockImplementationOnce(() => {
      const at = TextSelection.atEnd(view.state.doc);
      view.dispatch(view.state.tr.setSelection(at));
    });
    const result = await runSelectionAction(view, provider({ comments }), {
      action: 'review',
      mode: 'direct',
      onCommit,
    });
    expect(result.ok).toBe(true);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(listCommentAnchors(view.state.doc)).toHaveLength(1);
    expect(view.state.selection.eq(TextSelection.atEnd(view.state.doc))).toBe(true);
  });

  it.each(['limited', 'queued', 'dropped', 'unmounted'])(
    'DOCE-AUTOMATION-5.2 DOCE-EDITOR-6.1 reports only committed threads (%s)',
    async (scenario) => {
      const view = viewOf(0, 0);
      const queue: Transaction[] = [];
      if (scenario === 'limited') {
        const plugins = createDocumentEditing(documentSchema, { limit: { characters: 12 } });
        view.updateState(view.state.reconfigure({ plugins }));
      } else
        view.setProps({
          dispatchTransaction: (tr) => {
            queue.push(tr);
          },
        });
      const at = { elementId: 'a1a1a1a1', from: 0, to: 3 };
      const adapter = provider({
        comments: [{ ...at, from: 4, to: 7, text: 'Why?' }],
        replacements: [{ ...at, text: 'Three' }],
      });
      const onCommit = vi.fn();
      const result = await runSelectionAction(view, adapter, {
        action: 'edit',
        mode: 'direct',
        onCommit,
      });
      expect(result).toMatchObject({
        ok: false,
        error: { kind: scenario === 'limited' ? 'refused' : 'pending' },
      });
      expect(onCommit).not.toHaveBeenCalled();
      expect(listCommentAnchors(view.state.doc)).toHaveLength(0);
      if (scenario === 'queued') {
        const [tr] = queue;
        if (!tr) throw new Error('The dispatch was expected to be queued');
        const next = view.state.apply(tr);
        expect(onCommit).not.toHaveBeenCalled();
        view.updateState(next);
        view.updateState(next);
        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(listCommentAnchors(view.state.doc)).toHaveLength(1);
      }
      if (scenario === 'unmounted') {
        view.destroy();
        expect(onCommit).not.toHaveBeenCalled();
      }
    },
  );

  it('DOCE-AUTOMATION-5.3 writes nothing over text the writer changed while the provider answered', async () => {
    const view = viewOf(0, 0);
    const adapter: SelectionActionsAdapter = {
      agent: 'agent-1',
      run: () => {
        view.dispatch(
          view.state.tr.insertText('Zero ', TextSelection.atStart(view.state.doc).from),
        );
        return Promise.resolve({
          ok: true,
          value: { replacements: [{ elementId: 'a1a1a1a1', from: 0, to: 3, text: 'Uno' }] },
        });
      },
    };
    const result = await runSelectionAction(view, adapter, { action: 'translate' });
    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'refused', cause: { kind: 'stale' } },
    });
    expect(textOf(view.state)).toBe('Zero One two|Three');
  });

  it('DOCE-AUTOMATION-5.3 keeps a rejected provider request inside the host result contract', async () => {
    const view = viewOf(0, 0);
    const adapter: SelectionActionsAdapter = {
      agent: 'agent-1',
      run: () => Promise.reject(new Error('Provider offline')),
    };
    await expect(runSelectionAction(view, adapter, { action: 'review' })).resolves.toEqual({
      ok: false,
      error: { kind: 'host', cause: { kind: 'unavailable', message: 'Provider offline' } },
    });
    expect(textOf(view.state)).toBe('One two|Three');
  });

  it('DOCE-AUTOMATION-5.3 omits a cancelled request before sending any selected text', async () => {
    const view = viewOf(0, 0);
    const calls: SelectionActionRequest[] = [];
    const result = await runSelectionAction(view, provider({}, calls), {
      action: 'review',
      signal: AbortSignal.abort(),
    });
    expect(result).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(calls).toEqual([]);
  });

  it('DOCE-AUTOMATION-5.3 refuses changes outside the passages, a failed provider and an abort', async () => {
    const outside = createSelectionActionEdits(
      [{ elementId: 'a1a1a1a1', from: 4, to: 7, text: 'two', blockType: 'paragraph' }],
      { replacements: [{ elementId: 'a1a1a1a1', from: 0, to: 3, text: 'Uno' }] },
    );
    expect(outside).toEqual({ outside: 0 });
    const view = viewOf(0, 0);
    const failing: SelectionActionsAdapter = {
      agent: 'agent-1',
      run: () => Promise.resolve({ ok: false, error: { kind: 'unavailable' } }),
    };
    expect(await runSelectionAction(view, failing, { action: 'review' })).toMatchObject({
      error: { kind: 'host' },
    });
    const controller = new AbortController();
    controller.abort();
    const answer = { replacements: [{ elementId: 'a1a1a1a1', from: 0, to: 3, text: 'Uno' }] };
    const aborted = await runSelectionAction(view, provider(answer), {
      action: 'review',
      signal: controller.signal,
    });
    expect(aborted).toMatchObject({ ok: false, error: { kind: 'aborted' } });
    expect(textOf(view.state)).toBe('One two|Three');
  });

  it('DOCE-HOST-1.30 gives the provider the signal beside the request', async () => {
    const view = viewOf(0, 5);
    const given: (HostCallOptions | undefined)[] = [];
    const asked: SelectionActionRequest[] = [];
    const adapter: SelectionActionsAdapter = {
      agent: 'agent-1',
      run: (request, options) => {
        asked.push(request);
        given.push(options);
        return Promise.resolve({ ok: true, value: {} });
      },
    };
    const controller = new AbortController();
    await runSelectionAction(view, adapter, { action: 'review', signal: controller.signal });
    expect(asked[0]).not.toHaveProperty('signal');
    expect(given).toEqual([{ signal: controller.signal }]);
  });
});
