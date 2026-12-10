import { act, render, screen, waitFor, within } from '@testing-library/react';
import { EditorState } from 'prosemirror-state';
import { createRef, type Ref, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { expectPresent } from '../../../test/narrowing.js';
import { readRegressionDocument, readRegressionTemplate } from '../../../test/stored-fixtures.js';
import { createDocumentEditing } from '../../engine/index.js';
import { createReferences, listReferences, refreshReferences } from '../../engine/references.js';
import { readDocumentFile } from '../../model/index.js';
import { DocumentEditor } from './document-editor.js';
import type { DocumentEditorHandle } from './editor-handle.js';

const template = readRegressionTemplate('regression-base');

// The cross-references document, another writer's pending insertion inside its first reference.
function withPendingInsertion(): EditorState {
  const { doc } = readDocumentFile(readRegressionDocument('cross-references'), documentSchema);
  const state = EditorState.create({
    doc,
    plugins: [
      ...createDocumentEditing(documentSchema),
      createReferences({ template: () => template }),
    ],
  });
  const [first] = listReferences(state.doc);
  if (!first) throw new Error('No reference.');
  const insertion = expectPresent(documentSchema.marks.insertion).create({
    dataId: 's1',
    dataAuthor: 'ada',
  });
  return state.apply(state.tr.addMark(first.from, first.from + 2, insertion));
}

function Harness({ handle, start }: { handle: Ref<DocumentEditorHandle>; start: EditorState }) {
  const [state, setState] = useState(start);
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={template}
      layout="web"
      author="writer"
      handleRef={handle}
      aria-label="Report"
    />
  );
}

installEditorDom();

describe('references an update left', () => {
  it('DOCE-EDITOR-4.17 DOCE-REFERENCES-1.8 says how many until the writer’s next change', async () => {
    const handle = createRef<DocumentEditorHandle>();
    const start = withPendingInsertion();
    const [first] = listReferences(start.doc);
    render(<Harness handle={handle} start={start} />);
    await act(() => handle.current?.whenSettled());
    act(() => {
      handle.current?.run(refreshReferences(template));
    });
    const region = await screen.findByRole('region', { name: 'Document notices' });
    expect(region.querySelector('[data-banner="references-left"]')).toBeInTheDocument();
    expect(
      within(region).getByText(/^One reference holds a pending suggestion/u),
    ).toBeInTheDocument();
    const doc = handle.current?.view()?.state.doc;
    const [kept] = doc ? listReferences(doc) : [];
    expect(kept && doc?.textBetween(kept.from, kept.to)).toBe(
      first && start.doc.textBetween(first.from, first.to),
    );
    act(() => {
      handle.current?.run((state, dispatch) => {
        dispatch?.(state.tr.insertText('x', 1));
        return true;
      });
    });
    await waitFor(() =>
      expect(document.querySelector('[data-banner="references-left"]')).not.toBeInTheDocument(),
    );
  });
});
