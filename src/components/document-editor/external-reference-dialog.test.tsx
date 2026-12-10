import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { expect, it, vi } from 'vitest';
import { deferred } from '../../../test/deferred.js';
import { documentSchema } from '../../../test/document-markup.js';
import { insertReference } from '../../engine/index.js';
import type { ReferenceSourceAdapter } from '../../host/index.js';
import { readDocumentFile } from '../../model/index.js';
import type { ReferenceBaseline } from '../../model/reference-format.js';
import { DEFAULT_EDITOR_LABELS } from './editor-labels.js';
import { ExternalReferenceDialog } from './external-reference-dialog.js';

type Search = ReferenceSourceAdapter['search'];

const baseline = (title: string, documentId = 'catalogue'): ReferenceBaseline => ({
  version: 1,
  documentId,
  numbering: 'REF-1',
  title,
  revision: null,
  revisionLabel: '',
  target: null,
  defaultLabel: title,
});

const searchResult = (title: string): Awaited<ReturnType<Search>> => ({
  ok: true,
  value: [
    {
      refType: 'external-document',
      label: title,
      baseline: baseline(title),
    },
  ],
});

function editorView() {
  const { doc } = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content: [{ type: 'paragraph' }] }] },
    documentSchema,
  );
  return new EditorView(document.createElement('div'), { state: EditorState.create({ doc }) });
}

it('DOCE-REFERENCES-3.1 inserts the visible citation when a superseded search answers late', async () => {
  const user = userEvent.setup();
  const earlier = deferred<Awaited<ReturnType<Search>>>();
  const search = vi.fn<Search>((query) => {
    if (query === 'first') return earlier.promise;
    return Promise.resolve(
      query === 'second' ? searchResult('Current title') : { ok: true, value: [] },
    );
  });
  const view = editorView();
  render(
    <ExternalReferenceDialog
      view={view}
      labels={DEFAULT_EDITOR_LABELS}
      onClose={() => {}}
      source={{ search }}
      template={{ formatVersion: 1, id: 'base' }}
    />,
  );
  const documentField = screen.getByRole('combobox', { name: 'Document' });
  await user.type(documentField, 'first');
  await waitFor(() => expect(search).toHaveBeenCalledWith('first', expect.anything()));
  await user.clear(documentField);
  await user.type(documentField, 'second');
  const option = await screen.findByRole('option', { name: 'Current title' });
  await act(async () => earlier.resolve(searchResult('Superseded title')));
  await user.click(option);
  await user.click(screen.getByRole('button', { name: 'Insert' }));
  expect(view.dom).toHaveTextContent('REF-1 - Current title');
  view.destroy();
});

it('DOCE-REFERENCES-3.1 never offers the original citation target for a different document', async () => {
  const user = userEvent.setup();
  const view = editorView();
  const target = {
    id: 'original-heading',
    kind: 'heading',
    stable: true,
    numbering: '1',
    title: 'Original heading',
    label: '1. Original heading',
  };
  insertReference({
    kind: 'external',
    refType: 'external-document',
    baseline: { ...baseline('Original report', 'original'), target },
    text: 'Original citation',
  })(view.state, view.dispatch);
  const source: ReferenceSourceAdapter = {
    search: () => Promise.resolve(searchResult('Replacement report')),
    targets: (id) => Promise.resolve({ ok: true, value: id === 'original' ? [target] : [] }),
  };
  render(
    <ExternalReferenceDialog
      view={view}
      labels={DEFAULT_EDITOR_LABELS}
      onClose={() => {}}
      source={source}
      template={{ formatVersion: 1, id: 'base' }}
    />,
  );
  expect(screen.getByRole('combobox', { name: 'Target' })).toHaveValue('1. Original heading');
  const documentField = screen.getByRole('combobox', { name: 'Document' });
  await user.clear(documentField);
  await user.type(documentField, 'replacement');
  await user.click(await screen.findByRole('option', { name: 'Replacement report' }));
  await user.click(screen.getByRole('button', { name: /Target type/ }));
  await user.click(await screen.findByRole('option', { name: 'Heading' }));
  expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await user.type(screen.getByRole('combobox', { name: 'Target' }), 'original');
  expect(await screen.findByRole('listbox')).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: '1. Original heading' })).not.toBeInTheDocument();
  view.destroy();
});
