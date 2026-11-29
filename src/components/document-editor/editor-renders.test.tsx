import { render, screen } from '@testing-library/react';
import { EditorState, TextSelection } from 'prosemirror-state';
import { useEffect, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { createDocumentEditing } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from './document-editor.js';
import type * as Context from './editor-context.js';

// Counts the editor's own renders: the editor reads its context once in each run of its function.
const runs = vi.hoisted(() => ({ count: 0 }));
vi.mock('./editor-context.js', async (original) => {
  const actual = await original<typeof Context>();
  return {
    ...actual,
    useShownContext: (...args: Parameters<typeof actual.useShownContext>) => {
      runs.count += 1;
      return actual.useShownContext(...args);
    },
  };
});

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

const moving: { current: (at: number) => void } = { current: () => undefined };

function Editor() {
  const [state, setState] = useState(initial);
  useEffect(() => {
    moving.current = (at) =>
      setState((current) =>
        current.apply(current.tr.setSelection(TextSelection.create(current.doc, at))),
      );
  });
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      aria-label="Report"
    />
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe("the editor's own render", () => {
  it('DOCE-EDITOR-1.5 runs the editor once for each state it takes', async () => {
    render(<Editor />);
    await screen.findByRole('textbox', { name: 'Report' });
    await settle();
    const before = runs.count;
    for (const at of [2, 5, 9]) {
      moving.current(at);
      await settle();
    }
    expect(runs.count - before).toBe(3);
  });
});
