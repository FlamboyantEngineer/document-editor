import { fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState } from 'prosemirror-state';
import { type ReactNode, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { TEST_FONTS } from '../../../test/served-fonts.js';
import { createDocumentEditing } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor, type DocumentEditorProps } from './document-editor.js';
import { STATUS_BAR_ITEMS, ZOOM_LEVELS } from './document-status-bar.js';
import { DocumentModeStatus, DocumentWordStatus } from './status-items.js';

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'article' };

const initial = () =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Alpha beta gamma' }] }],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema),
  });

function Harness(
  props: Partial<DocumentEditorProps> & { readonly children?: ReactNode | undefined },
) {
  const [state, setState] = useState(initial);
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      aria-label="Report"
      {...props}
    />
  );
}

// The items at one end of the bar, by what they report.
function itemsAt(container: HTMLElement, end: 'start' | 'end') {
  return [
    ...container.querySelectorAll(
      `.de-document-editor__status-${end} > .de-document-editor__status-item`,
    ),
  ].map((item) => item.getAttribute('data-status'));
}

installEditorDom();

describe('DocumentStatusBar', () => {
  it('DOCE-EDITOR-5.1 shows the words and the mode, each item naming what it reports', () => {
    const { container } = render(<Harness statusBar onZoomChange={() => undefined} />);
    expect(itemsAt(container, 'start')).toEqual(['page', 'words', 'proofing', 'mode']);
    expect(itemsAt(container, 'end')).toEqual(['zoom']);
    const bar = screen.getByRole('group', { name: 'Document status' });
    expect(bar).toHaveTextContent('3 words');
    expect(bar).toHaveTextContent('Editing');
  });

  it('DOCE-EDITOR-5.5 lets the host reorder, drop and move the items and add its own', () => {
    const { container } = render(
      <Harness
        statusBar={{
          arrange: (items) => [
            ...items.filter((item) => item.id !== 'words' && item.id !== 'mode'),
            ...items
              .filter((item) => item.id === 'mode')
              .map((item) => ({ ...item, side: 'end' as const })),
            { id: 'workflow', side: 'end', content: 'In review' },
          ],
        }}
      />,
    );
    expect(itemsAt(container, 'start')).toEqual(['page', 'proofing']);
    expect(itemsAt(container, 'end')).toEqual(['mode', 'workflow']);
    expect(screen.getByText('In review')).toBeInTheDocument();
    expect(STATUS_BAR_ITEMS).toContain('words');
  });

  it('DOCE-EDITOR-5.5 shows the status parts a host places inside the editor', () => {
    render(
      <Harness isEditable={false}>
        <div role="note" aria-label="Host status">
          <DocumentWordStatus />
          <DocumentModeStatus />
        </div>
      </Harness>,
    );
    const note = screen.getByRole('note', { name: 'Host status' });
    expect(note).toHaveTextContent('3 words');
    expect(note).toHaveTextContent('Reading');
  });

  it('DOCE-EDITOR-5.5 shows nothing for a status part outside an editor', () => {
    const { container } = render(<DocumentWordStatus />);
    expect(container).toBeEmptyDOMElement();
  });

  it('DOCE-EDITOR-6.4 steps the zoom once a pinch has travelled as far as a wheel notch', () => {
    const onZoomChange = vi.fn<(zoom: number) => void>();
    render(<Harness zoom={100} onZoomChange={onZoomChange} />);
    const document = screen.getByRole('textbox', { name: 'Report' });
    for (let index = 0; index < 4; index += 1) {
      fireEvent.wheel(document, { deltaY: -4, ctrlKey: true });
    }
    expect(onZoomChange).not.toHaveBeenCalled();
    for (let index = 0; index < 20; index += 1) {
      fireEvent.wheel(document, { deltaY: -4, ctrlKey: true });
    }
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    fireEvent.wheel(document, { deltaY: 100, metaKey: true });
    expect(onZoomChange).toHaveBeenCalledTimes(2);
  });

  it('DOCE-EDITOR-6.4 steps through five zoom levels by default, from half size to one and a half', () => {
    expect(ZOOM_LEVELS).toEqual([50, 75, 100, 125, 150]);
  });

  it('DOCE-EDITOR-6.4 shows no zoom and leaves Ctrl+wheel to the browser without onZoomChange', () => {
    const { container } = render(<Harness statusBar />);
    expect(itemsAt(container, 'end')).not.toContain('zoom');
    expect(container.querySelector('.de-document-editor__zoom')).toBeNull();
    const wheel = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, cancelable: true });
    screen.getByRole('textbox', { name: 'Report' }).dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(false);
  });

  it("DOCE-EDITOR-5.1 says the words in the host's wording", () => {
    render(
      <Harness
        statusBar
        labels={{
          wordStatus: (words, selected) =>
            `Words: ${words} (${selected === null ? 'No Selection' : `Selection: ${selected}`})`,
        }}
      />,
    );
    const bar = screen.getByRole('group', { name: 'Document status' });
    expect(bar).toHaveTextContent('Words: 3 (No Selection)');
  });

  // With the fonts served, so the pages stay laid out rather than falling back to the web layout.
  it("DOCE-EDITOR-5.1 says the page in the host's wording", async () => {
    render(
      <Harness
        statusBar
        layout="page"
        labels={{ pageStatus: (page, pages) => `Page ${page} / ${pages}` }}
        host={{ fonts: TEST_FONTS }}
      />,
    );
    const bar = screen.getByRole('group', { name: 'Document status' });
    await vi.waitFor(() => expect(bar).toHaveTextContent('Page 1 / 1'));
  });

  it('DOCE-EDITOR-6.39 offers Fit width beside the levels on pages, and a level chosen ends the fit', async () => {
    const user = userEvent.setup();
    const onZoomFitChange = vi.fn();
    const onZoomChange = vi.fn();
    const { unmount } = render(
      <Harness
        statusBar
        layout="page"
        zoom={100}
        zoomFit="width"
        onZoomChange={onZoomChange}
        onZoomFitChange={onZoomFitChange}
        host={{ fonts: TEST_FONTS }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Zoom presets' }));
    const items = screen.getAllByRole('menuitem').map((item) => item.textContent);
    expect(items).toEqual(['50%', '75%', '100%', '125%', '150%', 'Fit width']);
    await user.click(screen.getByRole('menuitem', { name: 'Fit width' }));
    expect(onZoomFitChange).toHaveBeenLastCalledWith('width');
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(onZoomFitChange).toHaveBeenLastCalledWith(undefined);
    expect(onZoomChange).toHaveBeenLastCalledWith(125);
    unmount();
    // In the web layout, or without onZoomFitChange, the control has no presets.
    render(
      <Harness
        statusBar
        zoom={100}
        onZoomChange={onZoomChange}
        onZoomFitChange={onZoomFitChange}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Zoom presets' })).not.toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.32 makes the reading mode the control that switches back, while the host offers modes', async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    const { container, rerender } = render(
      <Harness statusBar isEditable={false} onModeChange={onModeChange} />,
    );
    const item = () => container.querySelector('[data-status="mode"]');
    await user.click(await screen.findByRole('button', { name: /Reading/ }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Editing/ }));
    expect(onModeChange).toHaveBeenCalledWith('edit');
    rerender(<Harness statusBar onModeChange={onModeChange} />);
    expect(item()).toHaveTextContent('Editing');
    expect(item()?.querySelector('button')).toBeNull();
    rerender(<Harness statusBar isEditable={false} />);
    expect(item()).toHaveTextContent('Reading');
    expect(item()?.querySelector('button')).toBeNull();
  });
});
