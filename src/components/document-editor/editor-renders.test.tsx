import { render, screen } from '@testing-library/react';
import { EditorState, TextSelection } from 'prosemirror-state';
import { type RefObject, useEffect, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { createDocumentEditing } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from './document-editor.js';
import type * as Context from './editor-context.js';
import type * as FirstLayout from './first-layout.js';

// Counts the editor's own renders: the editor reads its context once in each run of its function;
// and the surface's, through what stands before the document in it.
const runs = vi.hoisted(() => ({ count: 0, surface: 0 }));
vi.mock('./first-layout.js', async (original) => {
  const actual = await original<typeof FirstLayout>();
  return {
    ...actual,
    FirstLayoutCover: (...args: Parameters<typeof actual.FirstLayoutCover>) => {
      runs.surface += 1;
      return actual.FirstLayoutCover(...args);
    },
  };
});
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
    const before = runs.count;
    for (const at of [2, 5, 9]) {
      moving.current(at);
      await settle();
    }
    expect(runs.count - before).toBe(3);
  });

  it('DOCE-EDITOR-1.7 leaves the surface around the document undrawn while the host props stay the same', async () => {
    render(<Editor />);
    await screen.findByRole('textbox', { name: 'Report' });
    await settle();
    const before = runs.surface;
    for (const at of [2, 5, 9]) {
      moving.current(at);
      await settle();
    }
    expect(runs.surface - before).toBe(0);
  });
});
