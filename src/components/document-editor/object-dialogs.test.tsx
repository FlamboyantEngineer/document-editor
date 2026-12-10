import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState } from 'prosemirror-state';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { deferred } from '../../../test/deferred.js';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { expectInstance } from '../../../test/narrowing.js';
import { createDocumentEditing } from '../../engine/index.js';
import type { DiagramAdapter } from '../../host/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { createValueStore } from '../../session/value-store.js';
import { EditorModal, type HostDialogProps } from './dialog-parts.js';
import { DocumentEditor, type DocumentEditorProps } from './document-editor.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import { useDocumentEditor } from './editor-store.js';
import type { EditorSession } from './save-status-item.js';

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'article' };

const initial = () =>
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
    plugins: createDocumentEditing(documentSchema),
  });

function Details({ view, onClose }: HostDialogProps) {
  return (
    <EditorModal view={view} onClose={onClose} title="Details">
      The details of the selection.
    </EditorModal>
  );
}

const DIALOGS = { details: Details };

// The host's control inside the editor that opens the host's dialog.
function OpenDetails() {
  const editor = useDocumentEditor();
  return (
    <>
      <button type="button" onClick={() => editor?.openDialog({ kind: 'host', name: 'details' })}>
        Open details
      </button>
      <button type="button" onClick={() => editor?.openDialog({ kind: 'figure' })}>
        Open figure
      </button>
      <button type="button" onClick={() => editor?.openDialog({ kind: 'math', display: true })}>
        Open math
      </button>
      <button type="button" onClick={() => editor?.openDialog({ kind: 'link' })}>
        Open link
      </button>
      <button type="button" onClick={() => editor?.openDialog({ kind: 'diagram' })}>
        Draw diagram
      </button>
    </>
  );
}

function Harness({
  editable,
  host,
  labels,
  session,
}: {
  editable: boolean;
  host?: DocumentEditorProps['host'];
  labels?: Partial<DocumentEditorLabels>;
  session?: EditorSession;
}) {
  const [state, setState] = useState(initial);
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      isEditable={editable}
      dialogs={DIALOGS}
      host={host}
      labels={labels}
      session={session}
      aria-label="Report"
    >
      <OpenDetails />
    </DocumentEditor>
  );
}

installEditorDom();

const math = () => screen.queryByRole('dialog', { name: 'Display math' });

const details = () => screen.queryByRole('dialog', { name: 'Details' });

const session = (): EditorSession => ({
  document: createValueStore({ pin: null, templateUpdate: null }),
  status: createValueStore({ load: 'ready', save: 'idle', error: null, dirty: false, draft: null }),
  save: () => Promise.resolve(true),
});

describe('the dialog the editor shows', () => {
  it('DOCE-EDITOR-4.16 opens a dialog of the host while the writer can edit', async () => {
    const user = userEvent.setup();
    render(<Harness editable />);
    await user.click(screen.getByRole('button', { name: 'Open details' }));
    expect(await screen.findByRole('dialog', { name: 'Details' })).toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.16 does not keep a dialog asked for while the document is read', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness editable={false} />);
    await user.click(screen.getByRole('button', { name: 'Open details' }));
    expect(details()).not.toBeInTheDocument();
    rerender(<Harness editable />);
    expect(details()).not.toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.16 closes a dialog for good once the document is read', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness editable />);
    await user.click(screen.getByRole('button', { name: 'Open details' }));
    expect(await screen.findByRole('dialog', { name: 'Details' })).toBeInTheDocument();
    rerender(<Harness editable={false} />);
    expect(details()).not.toBeInTheDocument();
    rerender(<Harness editable />);
    expect(details()).not.toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.16 cancels a pending drawing when the host opens another session', async () => {
    const user = userEvent.setup();
    const drawn = deferred<Awaited<ReturnType<DiagramAdapter['edit']>>>();
    const edit = vi.fn<DiagramAdapter['edit']>(() => drawn.promise);
    const host = { diagrams: { edit } };
    const first = session();
    const { rerender } = render(<Harness editable host={host} session={first} />);
    await user.click(screen.getByRole('button', { name: 'Draw diagram' }));
    await waitFor(() => expect(edit).toHaveBeenCalled());
    const signal = edit.mock.calls[0]?.[1]?.signal;
    rerender(<Harness editable host={host} session={{ ...first }} />);
    expect(signal?.aborted).toBe(false);
    rerender(<Harness editable host={host} session={session()} />);
    await act(async () =>
      drawn.resolve({ ok: true, value: { assetId: 'drawing', width: 100, height: 100 } }),
    );
    expect(screen.queryByRole('figure')).not.toBeInTheDocument();
    expect(signal?.aborted).toBe(true);
  });

  it('DOCE-EDITOR-4.16 closes on a press outside until a field is edited, then only on Escape', async () => {
    const user = userEvent.setup();
    render(<Harness editable />);
    await user.click(screen.getByRole('button', { name: 'Open math' }));
    await screen.findByRole('dialog', { name: 'Display math' });
    await user.click(document.body);
    await waitFor(() => expect(math()).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Open math' }));
    const dialog = await screen.findByRole('dialog', { name: 'Display math' });
    await user.type(within(dialog).getByRole('textbox', { name: 'LaTeX' }), 'x^2');
    await user.click(document.body);
    expect(math()).toBeInTheDocument();
    // The modal takes focus back from the stray click a frame later; Escape then reaches it.
    await waitFor(() =>
      expect(dialog).toContainElement(expectInstance(document.activeElement, HTMLElement)),
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(math()).not.toBeInTheDocument());
  });

  it('DOCE-EDITOR-4.5 refuses a link to text that is not a whole address, and says why', async () => {
    const user = userEvent.setup();
    render(<Harness editable />);
    await user.click(screen.getByRole('button', { name: 'Open link' }));
    const dialog = await screen.findByRole('dialog', { name: 'Link' });
    const address = within(dialog).getByRole('textbox', { name: 'Address' });
    await user.type(address, 'not a url{Enter}');
    expect(screen.getByRole('dialog', { name: 'Link' })).toBeInTheDocument();
    expect(address).toHaveAccessibleErrorMessage(
      'Enter a whole web, mail or telephone address, such as https://example.com.',
    );
    await user.clear(address);
    await user.type(address, 'javascript:alert(1){Enter}');
    expect(screen.getByRole('dialog', { name: 'Link' })).toBeInTheDocument();
    expect(address).toHaveAttribute('aria-invalid', 'true');
  });

  it('DOCE-ENTRY-2.2 loads the figure dialog on first use, then focuses it and hands focus back', async () => {
    const user = userEvent.setup();
    render(<Harness editable />);
    await user.click(screen.getByRole('button', { name: 'Open figure' }));
    const dialog = await screen.findByRole('dialog', { name: 'Figure' });
    expect(dialog).toContainElement(expectInstance(document.activeElement, HTMLElement));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Figure' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Report' })).toHaveFocus();
  });

  it('DOCE-EDITOR-4.5 shows a cheat sheet of common math and a link to the full reference under the preview', async () => {
    const user = userEvent.setup();
    render(<Harness editable />);
    await user.click(screen.getByRole('button', { name: 'Open math' }));
    const dialog = await screen.findByRole('dialog', { name: 'Display math' });
    const sheet = within(dialog).getByRole('region', { name: 'Common math' });
    expect(within(sheet).getByText('Fraction')).toBeInTheDocument();
    expect(within(sheet).getByText(String.raw`\frac{a}{b}`)).toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: /^Full LaTeX math reference/ })).toHaveAttribute(
      'href',
      'https://en.wikibooks.org/wiki/LaTeX/Mathematics',
    );
    // The preview says invalid math is invalid, with its reason, and recovers once it is fixed.
    await user.type(within(dialog).getByRole('textbox', { name: 'LaTeX' }), String.raw`\frac{{a}`);
    expect(await within(dialog).findByText('Invalid math')).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: 'LaTeX' }), '{{}{{b}');
    await waitFor(() => expect(within(dialog).queryByText('Invalid math')).not.toBeInTheDocument());
    // Closed and opened again, the dialog starts afresh.
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Open math' }));
    const again = await screen.findByRole('dialog', { name: 'Display math' });
    expect(within(again).getByRole('textbox', { name: 'LaTeX' })).toHaveValue('');
  });

  it("DOCE-EDITOR-4.5 shows the host's words for the math cheat sheet and its link", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        editable
        labels={{
          mathCheatSheet: 'Cheat sheet',
          mathReference: 'LaTeX documentation',
          mathReferenceHref: 'https://example.com/latex',
        }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Open math' }));
    const dialog = await screen.findByRole('dialog', { name: 'Display math' });
    const sheet = within(dialog).getByRole('region', { name: 'Cheat sheet' });
    expect(within(sheet).getByRole('link', { name: /^LaTeX documentation/ })).toHaveAttribute(
      'href',
      'https://example.com/latex',
    );
  });

  it('DOCE-EDITOR-4.5 writes an example at the caret of the source and inserts with Mod-Enter', async () => {
    const user = userEvent.setup();
    render(<Harness editable />);
    await user.click(screen.getByRole('button', { name: 'Open math' }));
    const dialog = await screen.findByRole('dialog', { name: 'Display math' });
    const source = within(dialog).getByRole('textbox', { name: 'LaTeX' });
    await user.type(source, 'y = ');
    await user.click(within(dialog).getByRole('button', { name: /^Fraction/ }));
    expect(source).toHaveValue(String.raw`y = \frac{a}{b}`);
    // The caret follows the example, in the source, so typing goes on after it.
    expect(source).toHaveFocus();
    await user.type(source, ' + 1');
    expect(source).toHaveValue(String.raw`y = \frac{a}{b} + 1`);
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Display math' })).not.toBeInTheDocument(),
    );
    expect(document.querySelector('.de-math[data-display]')).not.toBeNull();
  });
});
