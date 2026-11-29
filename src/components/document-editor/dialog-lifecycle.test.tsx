import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../../../test/deferred.js';
import { findNode, parseMarkup } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import type { CodeSourceAdapter, GlossaryAdapter } from '../../host/index.js';
import { AbbreviationDialog } from './abbreviation-dialog.js';
import { DEFAULT_EDITOR_LABELS as labels } from './editor-labels.js';
import { LinkedCodeDialog } from './linked-code-dialog.js';

installEditorDom();
const views: EditorView[] = [];
function editor() {
  const view = new EditorView(null, {
    state: EditorState.create({ doc: parseMarkup('<p>Report</p>') }),
  });
  views.push(view);
  return view;
}
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

const entry = {
  id: 'cpu',
  abbreviation: 'CPU',
  expansion: 'Central processing unit',
  archivedAt: null,
  createdBy: 'writer',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
};

describe('object dialogs with a changing host', () => {
  it('DOCE-REFERENCES-3.2 drops a pending glossary insertion once its dialog closes', async () => {
    const user = userEvent.setup();
    const view = editor();
    const original = view.state.doc;
    const pending = deferred<Awaited<ReturnType<GlossaryAdapter['create']>>>();
    const glossary: GlossaryAdapter = {
      search: async () => ({ ok: true, value: [] }),
      create: vi.fn(() => pending.promise),
      resolve: async () => ({ ok: true, value: [] }),
    };
    const onClose = vi.fn();
    const { unmount } = render(
      <AbbreviationDialog view={view} labels={labels} onClose={onClose} glossary={glossary} />,
    );
    await user.type(screen.getByRole('textbox', { name: labels.abbreviationText }), 'CPU');
    await user.type(
      screen.getByRole('textbox', { name: labels.expansion }),
      'Central processing unit',
    );
    await user.click(screen.getByRole('button', { name: labels.addToGlossary }));
    expect(glossary.create).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => pending.resolve({ ok: true, value: entry }));
    expect(view.state.doc.eq(original)).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('DOCE-REFERENCES-3.2 drops a previous glossary match when the host replaces the glossary', async () => {
    const user = userEvent.setup();
    const view = editor();
    const currentLookup = deferred<Awaited<ReturnType<GlossaryAdapter['search']>>>();
    const previous: GlossaryAdapter = {
      search: async () => ({ ok: true, value: [entry] }),
      create: async () => ({ ok: true, value: entry }),
      resolve: async () => ({ ok: true, value: [entry] }),
    };
    const current: GlossaryAdapter = { ...previous, search: () => currentLookup.promise };
    const props = { view, labels, onClose: vi.fn() };
    const { rerender } = render(<AbbreviationDialog {...props} glossary={previous} />);
    await user.type(
      screen.getByRole('textbox', { name: labels.abbreviationText }),
      entry.abbreviation,
    );
    await user.type(screen.getByRole('textbox', { name: labels.expansion }), entry.expansion);
    expect(await screen.findByRole('button', { name: labels.useGlossaryEntry })).toBeEnabled();
    rerender(<AbbreviationDialog {...props} glossary={current} />);
    expect(screen.queryByRole('button', { name: labels.useGlossaryEntry })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: labels.abbreviationText })).toHaveValue(
      entry.abbreviation,
    );
    await act(async () => currentLookup.resolve({ ok: true, value: [] }));
    expect(screen.getByRole('button', { name: labels.addToGlossary })).toBeEnabled();
  });

  it('DOCE-REFERENCES-3.2 keeps the draft editable after a glossary lookup throws', async () => {
    const user = userEvent.setup();
    const glossary: GlossaryAdapter = {
      search: () => {
        throw new Error('Glossary unavailable');
      },
      create: async () => ({ ok: true, value: entry }),
      resolve: async () => ({ ok: true, value: [] }),
    };
    render(
      <AbbreviationDialog view={editor()} labels={labels} glossary={glossary} onClose={vi.fn()} />,
    );
    await user.type(
      screen.getByRole('textbox', { name: labels.abbreviationText }),
      entry.abbreviation,
    );
    await user.type(screen.getByRole('textbox', { name: labels.expansion }), entry.expansion);
    expect(screen.getByRole('button', { name: labels.addToGlossary })).toBeEnabled();
  });

  it('DOCE-EDITOR-4.5 lets the current code source resolve before inserting its preview', async () => {
    const user = userEvent.setup();
    const view = editor();
    const pending = deferred<Awaited<ReturnType<CodeSourceAdapter['resolve']>>>();
    const previous: CodeSourceAdapter = {
      resolve: async () => ({ ok: true, value: { code: 'oldSource' } }),
    };
    const current: CodeSourceAdapter = { resolve: () => pending.promise };
    const props = { view, labels, onClose: vi.fn() };
    const { rerender } = render(<LinkedCodeDialog {...props} codeSource={previous} />);
    await user.click(screen.getByRole('textbox', { name: labels.codeAddress }));
    await user.paste('https://example.com/source.ts');
    const insert = screen.getByRole('button', { name: labels.insertAction });
    await waitFor(() => expect(insert).toBeEnabled());
    expect(screen.getByText('oldSource')).toBeInTheDocument();
    rerender(<LinkedCodeDialog {...props} codeSource={current} />);
    expect(insert).toBeDisabled();
    rerender(<LinkedCodeDialog {...props} codeSource={previous} />);
    expect(insert).toBeDisabled();
    rerender(<LinkedCodeDialog {...props} codeSource={current} />);
    expect(insert).toBeDisabled();
    expect(screen.queryByText('oldSource')).not.toBeInTheDocument();
    await act(async () => pending.resolve({ ok: true, value: { code: 'newSource' } }));
    await waitFor(() => expect(insert).toBeEnabled());
    await user.click(insert);
    expect(findNode(view.state.doc, 'linked_code_block')?.attrs.code).toBe('newSource');
  });

  it('DOCE-EDITOR-4.5 shows the failure of a code source that throws before returning a promise', async () => {
    const user = userEvent.setup();
    const source: CodeSourceAdapter = {
      resolve: () => {
        throw new Error('Source unavailable');
      },
    };
    render(
      <LinkedCodeDialog view={editor()} labels={labels} onClose={vi.fn()} codeSource={source} />,
    );
    await user.click(screen.getByRole('textbox', { name: labels.codeAddress }));
    await user.paste('https://example.com/source.ts');
    expect(await screen.findByText(labels.codeStatus('failed'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: labels.insertAction })).toBeDisabled();
  });
});
