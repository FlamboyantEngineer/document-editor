import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState } from 'prosemirror-state';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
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

function Editor({
  shortcuts,
  zoom,
  onZoomChange,
}: {
  shortcuts: ShortcutOverrides;
  zoom: number;
  onZoomChange: (zoom: number) => void;
}) {
  const [state, setState] = useState(() => initial(shortcuts));
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      aria-label="Report"
      zoom={zoom}
      onZoomChange={onZoomChange}
      menubar
    />
  );
}

const ZOOM_KEYS: ShortcutOverrides = {
  'zoom-in': 'Mod-=',
  'zoom-out': 'Mod--',
  'zoom-reset': 'Mod-0',
};

describe('the zoom keys', () => {
  it('DOCE-EDITOR-6.4 steps the zoom by the bound keys, never past the last level', async () => {
    const user = userEvent.setup();
    const onZoomChange = vi.fn<(zoom: number) => void>();
    const { rerender } = render(
      <Editor shortcuts={ZOOM_KEYS} zoom={100} onZoomChange={onZoomChange} />,
    );
    await user.click(screen.getByRole('textbox', { name: 'Report' }));
    await user.keyboard('{Control>}={/Control}');
    expect(onZoomChange).toHaveBeenLastCalledWith(125);
    await user.keyboard('{Control>}-{/Control}');
    expect(onZoomChange).toHaveBeenLastCalledWith(75);
    rerender(<Editor shortcuts={ZOOM_KEYS} zoom={150} onZoomChange={onZoomChange} />);
    onZoomChange.mockClear();
    const event = new KeyboardEvent('keydown', {
      key: '=',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    screen.getByRole('textbox', { name: 'Report' }).dispatchEvent(event);
    // Past the last level nothing changes, and the browser's own zoom stays off.
    expect(onZoomChange).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
    await user.keyboard('{Control>}0{/Control}');
    expect(onZoomChange).toHaveBeenLastCalledWith(100);
  });

  it('DOCE-EDITOR-6.4 binds no zoom key by default, leaving them to the browser', async () => {
    const user = userEvent.setup();
    const onZoomChange = vi.fn<(zoom: number) => void>();
    render(<Editor shortcuts={{}} zoom={100} onZoomChange={onZoomChange} />);
    const document = screen.getByRole('textbox', { name: 'Report' });
    await user.click(document);
    const event = new KeyboardEvent('keydown', {
      key: '=',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(onZoomChange).not.toHaveBeenCalled();
  });

  it('DOCE-EDITOR-6.4 shows the bound zoom keys in the View menu', async () => {
    const user = userEvent.setup();
    render(<Editor shortcuts={ZOOM_KEYS} zoom={100} onZoomChange={() => undefined} />);
    await user.click(screen.getByRole('menuitem', { name: 'View' }));
    expect(await screen.findByRole('menuitem', { name: /Zoom in/ })).toHaveTextContent(/Ctrl\+=/);
    expect(screen.getByRole('menuitem', { name: /Actual size/ })).toHaveTextContent(/Ctrl\+0/);
  });
});
