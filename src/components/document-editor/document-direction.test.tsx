// The document's one direction on the content element (DOCE-PAGINATION-9.12).

import { render, screen } from '@testing-library/react';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { createDocumentEditing } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from './document-editor.js';

const stateWith = (direction?: 'ltr' | 'rtl') =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        ...(direction ? { direction } : {}),
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'שלום world' }] }],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema),
  });

const editor = (state: EditorState, template: TemplateFile) => (
  <DocumentEditor
    state={state}
    onStateChange={() => undefined}
    template={template}
    layout="web"
    aria-label="Notes"
  />
);

installEditorDom();

describe('document direction', () => {
  it('DOCE-PAGINATION-9.12 runs the content in the document direction, else the template one, else left to right', () => {
    const plain: TemplateFile = { formatVersion: 1, id: 'plain' };
    const rtl: TemplateFile = { formatVersion: 1, id: 'rtl', direction: 'rtl' };
    const content = () => screen.getByRole('textbox', { name: 'Notes' });
    const { rerender } = render(editor(stateWith(), plain));
    // Right-to-left text does not decide the direction of a left-to-right document.
    expect(content()).toHaveAttribute('dir', 'ltr');
    rerender(editor(stateWith(), rtl));
    expect(content()).toHaveAttribute('dir', 'rtl');
    rerender(editor(stateWith('ltr'), rtl));
    expect(content()).toHaveAttribute('dir', 'ltr');
  });
});
