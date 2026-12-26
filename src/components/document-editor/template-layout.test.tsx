import { render, waitFor } from '@testing-library/react';
import { EditorState } from 'prosemirror-state';
import { createRef, type Ref, useState } from 'react';
import { expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { expectPresent } from '../../../test/narrowing.js';
import { TEST_FONTS } from '../../../test/served-fonts.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from './document-editor.js';
import type { DocumentEditorHandle } from './editor-handle.js';

function Harness({
  template,
  handle,
}: {
  template: TemplateFile;
  handle: Ref<DocumentEditorHandle>;
}) {
  const [state, setState] = useState(() =>
    EditorState.create({
      doc: readDocumentFile(
        {
          formatVersion: 1,
          sections: [
            {
              name: null,
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }],
            },
          ],
        },
        documentSchema,
      ).doc,
    }),
  );
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={template}
      handleRef={handle}
      host={{ fonts: TEST_FONTS }}
    />
  );
}

installEditorDom();

it(
  'DOCE-EDITOR-1.3 DOCE-PAGINATION-13.12 lays out changed page settings and keeps pages for reordered fields',
  { timeout: 15_000 },
  async () => {
    const margins = { left: '24px', right: '25px' };
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'report',
      page: { size: 'A4', margins },
      styles: { paragraph: { size: '12px' } },
    };
    const handle = createRef<DocumentEditorHandle>();
    const { container, rerender } = render(<Harness template={template} handle={handle} />);
    const settled = () =>
      waitFor(
        () =>
          expect(container.querySelector('.de-document-editor')).toHaveAttribute(
            'data-layout-state',
            'settled',
          ),
        { timeout: 5000 },
      );
    const editor = expectPresent(handle.current);
    await settled();
    const before = expectPresent(editor.debug.layoutStats()).layouts;
    const inputsKey = expectPresent(editor.pagesLayout()).inputsKey;
    const reordered: TemplateFile = {
      styles: template.styles,
      page: { margins: { right: margins.right, left: margins.left }, size: 'A4' },
      id: template.id,
      formatVersion: 1,
    };
    rerender(<Harness template={reordered} handle={handle} />);
    await settled();
    expect(editor.debug.layoutStats()?.layouts).toBe(before);
    expect(editor.pagesLayout()?.inputsKey).toBe(inputsKey);
    rerender(<Harness template={{ ...reordered, name: 'Renamed report' }} handle={handle} />);
    expect(editor.debug.layoutStats()?.layouts).toBe(before);
    expect(editor.pagesLayout()?.inputsKey).not.toBe(inputsKey);
    expect(editor.pagesLayout()?.provisional).toBe(false);
    const changed = { ...reordered, styles: { paragraph: { size: '20px' } } };
    rerender(<Harness template={changed} handle={handle} />);
    await waitFor(() => expect(editor.debug.layoutStats()?.layouts).toBeGreaterThan(before), {
      timeout: 5000,
    });
  },
);
