import { render, screen } from '@testing-library/react';
import { EditorState, TextSelection } from 'prosemirror-state';
import { type RefObject, useEffect, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { countCommits } from '../../../test/render-counts.js';
import { createDocumentEditing } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from './document-editor.js';

installEditorDom();

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'plain' };

const initial = () =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One two three' }] }],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema),
  });

const moving: RefObject<(at: number) => void> = { current: () => undefined };

function Editor() {
  const [state, setState] = useState(initial);
  useEffect(() => {
    moving.current = (at) =>
      setState((current) =>
        current.apply(current.tr.setSelection(TextSelection.create(current.doc, at))),
      );
  }, []);
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      aria-label="Report"
      // A literal written anew on each render, with the same members.
      labels={{ viewport: 'Pages' }}
    />
  );
}

const settle = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 30);
  });

describe("the editor's own render", () => {
  it('DOCE-EDITOR-1.5 runs the editor once for each state it takes', async () => {
    render(<Editor />);
    await screen.findByRole('textbox', { name: 'Report' });
    await settle();
    const counts = await countCommits(async () => {
      for (const at of [2, 5, 9]) {
        moving.current(at);
        await settle();
      }
    });
    expect(counts.drawn.DocumentEditor).toBe(3);
  });

  it('DOCE-EDITOR-1.7 leaves the surface around the document undrawn while the host props stay the same', async () => {
    render(<Editor />);
    await screen.findByRole('textbox', { name: 'Report' });
    await settle();
    const counts = await countCommits(async () => {
      for (const at of [2, 5, 9]) {
        moving.current(at);
        await settle();
      }
    });
    // The editor draws again for each state; what stands before the document does not.
    expect(counts.drawn.DocumentEditor).toBe(3);
    expect(counts.drawn.FirstLayoutCover).toBeUndefined();
  });
});
