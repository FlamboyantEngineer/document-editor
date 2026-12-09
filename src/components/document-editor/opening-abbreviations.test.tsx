import { act, renderHook, waitFor } from '@testing-library/react';
import type { Attrs } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../../../test/deferred.js';
import { documentSchema } from '../../../test/document-markup.js';
import { createDocumentEditing } from '../../engine/index.js';
import type { HostResult } from '../../host/adapters.js';
import { createMemoryHost, type GlossaryAdapter } from '../../host/index.js';
import type { GlossaryEntry } from '../../model/glossary.js';
import { ABBREVIATION_CACHE_REFRESH_META, readDocumentFile } from '../../model/index.js';
import { useOpeningAbbreviations } from './opening-abbreviations.js';

const views: EditorView[] = [];

afterEach(() => {
  for (const view of views.splice(0)) if (!view.isDestroyed) view.destroy();
});

const ENTRY = {
  id: 'g1',
  abbreviation: 'GSE',
  expansion: 'Ground support equipment',
  archivedAt: null,
  createdBy: 'ada',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

// A glossary that has the entry as it reads now.
function glossary(): GlossaryAdapter & { resolve: ReturnType<typeof vi.fn> } {
  const { glossary: memory } = createMemoryHost();
  if (!memory) throw new Error('The memory host keeps a glossary.');
  return {
    ...memory,
    resolve: vi.fn(() => Promise.resolve({ ok: true as const, value: [ENTRY] })),
  };
}

// A view of a paragraph citing the entry by the expansion it read last, and the changes it takes.
function viewCiting(expansion: string) {
  const { doc } = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'abbreviation', attrs: { entry: 'g1', abbreviation: 'GSE', expansion } },
              ],
            },
          ],
        },
      ],
    },
    documentSchema,
  );
  const changes: Transaction[] = [];
  const view: EditorView = new EditorView(document.createElement('div'), {
    state: EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) }),
    dispatchTransaction: (tr) => {
      changes.push(tr);
      view.updateState(view.state.apply(tr));
    },
  });
  views.push(view);
  return { view, changes };
}

// The attributes of the last abbreviation the document cites.
const abbreviationOf = (view: EditorView) => {
  const found: Attrs[] = [];
  view.state.doc.descendants((node) => {
    if (node.type.name === 'abbreviation_reference') found.push(node.attrs);
  });
  return found.at(-1);
};

describe('refreshing abbreviations on opening', () => {
  it('DOCE-REFERENCES-3.3 brings stale abbreviations up to date once, as a cache refresh', async () => {
    const { view, changes } = viewCiting('Ground support');
    const source = glossary();
    const { rerender } = renderHook(
      ({ plugins }) =>
        useOpeningAbbreviations(view, {
          plugins,
          doc: view.state.doc,
          glossary: source,
          enabled: true,
        }),
      { initialProps: { plugins: view.state.plugins } },
    );
    await waitFor(() =>
      expect(abbreviationOf(view)).toMatchObject({ expansion: 'Ground support equipment' }),
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]?.getMeta(ABBREVIATION_CACHE_REFRESH_META)).toBe(true);
    expect(changes[0]?.getMeta('addToHistory')).toBe(false);
    rerender({ plugins: view.state.plugins });
    await Promise.resolve();
    expect(source.resolve).toHaveBeenCalledTimes(1);
  });

  it('DOCE-REFERENCES-3.3 writes nothing for current abbreviations, or when it may not write', async () => {
    const current = viewCiting('Ground support equipment');
    const source = glossary();
    renderHook(() =>
      useOpeningAbbreviations(current.view, {
        plugins: current.view.state.plugins,
        doc: current.view.state.doc,
        glossary: source,
        enabled: true,
      }),
    );
    await waitFor(() => expect(source.resolve).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(current.changes).toEqual([]);

    const off = viewCiting('Ground support');
    const unused = glossary();
    renderHook(() =>
      useOpeningAbbreviations(off.view, {
        plugins: off.view.state.plugins,
        doc: off.view.state.doc,
        glossary: unused,
        enabled: false,
      }),
    );
    await Promise.resolve();
    expect(unused.resolve).not.toHaveBeenCalled();
    expect(off.changes).toEqual([]);
  });

  it('DOCE-REFERENCES-3.3 drops an answer after opening refresh is disabled', async () => {
    const { view, changes } = viewCiting('Ground support');
    const answer = deferred<HostResult<readonly GlossaryEntry[]>>();
    const source: GlossaryAdapter = { ...glossary(), resolve: () => answer.promise };
    const { rerender } = renderHook(
      ({ enabled }) =>
        useOpeningAbbreviations(view, {
          plugins: view.state.plugins,
          doc: view.state.doc,
          glossary: source,
          enabled,
        }),
      { initialProps: { enabled: true } },
    );
    rerender({ enabled: false });
    await act(async () => answer.resolve({ ok: true, value: [ENTRY] }));
    expect(changes).toEqual([]);
    expect(abbreviationOf(view)).toMatchObject({ expansion: 'Ground support' });
  });

  it('DOCE-REFERENCES-3.3 uses a glossary supplied while the document is open', async () => {
    const { view } = viewCiting('Ground support');
    const { rerender } = renderHook(
      ({ source }: { source?: GlossaryAdapter }) =>
        useOpeningAbbreviations(view, {
          plugins: view.state.plugins,
          doc: view.state.doc,
          glossary: source,
          enabled: true,
        }),
      { initialProps: {} },
    );
    rerender({ source: glossary() });
    await waitFor(() => expect(abbreviationOf(view)).toMatchObject({ expansion: ENTRY.expansion }));
  });

  it('DOCE-REFERENCES-3.3 drops the previous glossary’s answer when the host replaces it', async () => {
    const { view, changes } = viewCiting('Ground support');
    const answer = deferred<HostResult<readonly GlossaryEntry[]>>();
    const source: GlossaryAdapter = { ...glossary(), resolve: () => answer.promise };
    const { rerender } = renderHook(
      ({ glossary }) =>
        useOpeningAbbreviations(view, {
          plugins: view.state.plugins,
          doc: view.state.doc,
          glossary,
          enabled: true,
        }),
      { initialProps: { glossary: source } },
    );
    rerender({ glossary: glossary() });
    await waitFor(() => expect(abbreviationOf(view)).toMatchObject({ expansion: ENTRY.expansion }));
    await act(async () =>
      answer.resolve({ ok: true, value: [{ ...ENTRY, expansion: 'Former expansion' }] }),
    );
    expect(abbreviationOf(view)).toMatchObject({ expansion: ENTRY.expansion });
    expect(changes).toHaveLength(1);
  });

  it('DOCE-REFERENCES-3.3 refreshes a new document given before the view shows it', async () => {
    const { view, changes } = viewCiting('Ground support');
    const given = view.state;
    // The view shows an earlier document, without abbreviations, until the host's new one arrives.
    const plain = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Plain' }] }],
          },
        ],
      },
      documentSchema,
    ).doc;
    const earlier = EditorState.create({
      doc: plain,
      plugins: createDocumentEditing(documentSchema),
    });
    view.updateState(earlier);
    const source = glossary();
    renderHook(() =>
      useOpeningAbbreviations(view, {
        plugins: given.plugins,
        doc: given.doc,
        glossary: source,
        enabled: true,
      }),
    );
    view.updateState(given);
    await waitFor(() =>
      expect(abbreviationOf(view)).toMatchObject({ expansion: 'Ground support equipment' }),
    );
    expect(changes).toHaveLength(1);
  });

  it('DOCE-REFERENCES-3.3 refreshes in the view that shows the document, when an earlier one did not yet', async () => {
    const shown = viewCiting('Ground support');
    const given = shown.view.state;
    // The first view still shows an earlier document when the glossary answers, and gives way to
    // a view of the document given.
    const stale = viewCiting('Ground support');
    const plain = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Plain' }] }],
          },
        ],
      },
      documentSchema,
    ).doc;
    stale.view.updateState(
      EditorState.create({ doc: plain, plugins: createDocumentEditing(documentSchema) }),
    );
    const source = glossary();
    const { rerender } = renderHook(
      ({ view }) =>
        useOpeningAbbreviations(view, {
          plugins: given.plugins,
          doc: given.doc,
          glossary: source,
          enabled: true,
        }),
      { initialProps: { view: stale.view } },
    );
    await waitFor(() => expect(source.resolve).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(stale.changes).toEqual([]);
    rerender({ view: shown.view });
    await waitFor(() =>
      expect(abbreviationOf(shown.view)).toMatchObject({ expansion: 'Ground support equipment' }),
    );
    expect(shown.changes).toHaveLength(1);
  });
});
