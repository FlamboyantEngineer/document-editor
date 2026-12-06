import { act, render, screen, waitFor } from '@testing-library/react';
import { EditorState } from 'prosemirror-state';
import { createRef, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { createDocumentEditing } from '../../engine/index.js';
import type { EditorOutlineEntry } from '../../engine/outline.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from '../document-editor/document-editor.js';
import type { DocumentEditorHandle } from '../document-editor/editor-handle.js';
import { DocumentOutline } from './document-outline.js';

installEditorDom();
const template: TemplateFile = { formatVersion: 1, id: 'article' };

it('DOCE-OUTLINE-2.1 gives a host filter the actual current heading and keeps its results within a heading', async () => {
  const handle = createRef<DocumentEditorHandle>();
  const include = vi.fn((entry: EditorOutlineEntry) => entry.active);
  function Outlined() {
    const [state, setState] = useState(() =>
      EditorState.create({
        doc: readDocumentFile(
          {
            formatVersion: 1,
            sections: [
              {
                name: null,
                content: [
                  {
                    type: 'heading',
                    attrs: { id: 'a1a1a1a1', level: 1 },
                    content: [{ type: 'text', text: 'First' }],
                  },
                  {
                    type: 'heading',
                    attrs: { id: 'b2b2b2b2', level: 1 },
                    content: [{ type: 'text', text: 'Second' }],
                  },
                ],
              },
            ],
          },
          documentSchema,
        ).doc,
        plugins: createDocumentEditing(documentSchema),
      }),
    );
    return (
      <DocumentEditor
        state={state}
        onStateChange={setState}
        template={template}
        layout="web"
        handleRef={handle}
      >
        <DocumentOutline include={include} />
      </DocumentEditor>
    );
  }
  render(<Outlined />);
  const select = (elementId: string, offset: number) =>
    act(() => {
      expect(handle.current?.select({ elementId, from: offset, to: offset })).toBe(true);
    });
  select('a1a1a1a1', 0);
  expect(await screen.findByRole('link', { name: 'First' })).toHaveAttribute(
    'aria-current',
    'location',
  );
  select('b2b2b2b2', 0);
  await waitFor(() =>
    expect(screen.getByRole('link', { name: 'Second' })).toHaveAttribute(
      'aria-current',
      'location',
    ),
  );
  expect(screen.queryByRole('link', { name: 'First' })).not.toBeInTheDocument();
  include.mockClear();
  select('b2b2b2b2', 2);
  expect(screen.getByRole('link', { name: 'Second' })).toHaveAttribute('aria-current', 'location');
  expect(include).not.toHaveBeenCalled();
});
