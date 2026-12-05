import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState } from 'prosemirror-state';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { expectInstance } from '../../../test/narrowing.js';
import { createDocumentEditing, type ShortcutOverrides } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from './document-editor.js';

installEditorDom();

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'plain' };

const initial = (shortcuts: ShortcutOverrides) =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Text' }] }],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema, { shortcuts }),
  });

function Editor({ shortcuts = {} }: { shortcuts?: ShortcutOverrides }) {
  const [state, setState] = useState(() => initial(shortcuts));
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      aria-label="Report"
      toolbar
      statusBar
    />
  );
}

const toolbar = () => screen.getByRole('toolbar', { name: 'Formatting' });

describe('the region keys', () => {
  it('DOCE-EDITING-2.14 moves from the document to the toolbar and back, skipping an empty status bar', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    const document = screen.getByRole('textbox', { name: 'Report' });
    // In the web layout the status bar holds nothing to focus.
    expect(screen.getByRole('group', { name: 'Document status' })).toBeInTheDocument();
    await user.click(document);
    await user.keyboard('{F6}');
    expect(toolbar()).toContainElement(expectInstance(window.document.activeElement, HTMLElement));
    await user.keyboard('{F6}');
    expect(document).toHaveFocus();
    await user.keyboard('{Shift>}{F6}{/Shift}');
    expect(toolbar()).toContainElement(expectInstance(window.document.activeElement, HTMLElement));
    await user.keyboard('{Escape}');
    expect(document).toHaveFocus();
    await user.keyboard('{Alt>}{F10}{/Alt}');
    expect(toolbar()).toContainElement(expectInstance(window.document.activeElement, HTMLElement));
  });

  it('DOCE-EDITING-2.14 follows a host remapping and leaves an unbound key alone', async () => {
    const user = userEvent.setup();
    render(<Editor shortcuts={{ 'next-region': 'Mod-F6', 'focus-document': null }} />);
    const document = screen.getByRole('textbox', { name: 'Report' });
    await user.click(document);
    await user.keyboard('{F6}');
    expect(document).toHaveFocus();
    await user.keyboard('{Control>}{F6}{/Control}');
    expect(toolbar()).toContainElement(expectInstance(window.document.activeElement, HTMLElement));
    await user.keyboard('{Escape}');
    expect(document).not.toHaveFocus();
  });
});
