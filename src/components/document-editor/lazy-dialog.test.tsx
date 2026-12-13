import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it, vi } from 'vitest';
import { deferred } from '../../../test/deferred.js';
import { parseMarkup } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { EditorStoreScope } from '../../../test/editor-store-scope.js';
import { createEditorContext } from './editor-context.js';
import { DEFAULT_EDITOR_LABELS } from './editor-labels.js';
import { DialogLoadFailed, lazyDialog } from './lazy-dialog.js';
import { SURFACE_LOADERS } from './lazy-surfaces.js';
import { SymbolButton } from './symbol-button.js';

installEditorDom();

describe('surfaces that load on first use', () => {
  it('DOCE-ENTRY-2.4 closes a dialog that failed to load, tells the writer, and loads it again next time', async () => {
    const load = vi
      .fn<() => Promise<(props: { onClose: () => void }) => React.ReactNode>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(() => <p>Loaded dialog</p>);
    const Dialog = lazyDialog(load);
    const failed = vi.fn();
    const onClose = vi.fn();
    const open = () => (
      <DialogLoadFailed value={failed}>
        <Dialog onClose={onClose} />
      </DialogLoadFailed>
    );
    const { unmount } = render(open(), { reactStrictMode: true });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(failed).toHaveBeenCalledTimes(1);
    unmount();
    render(open(), { reactStrictMode: true });
    expect(await screen.findByText('Loaded dialog')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it('DOCE-ENTRY-2.4 ignores a failure after closing and retries on the very next opening', async () => {
    const pending = deferred<void>();
    const load = vi
      .fn<() => Promise<(props: { onClose: () => void }) => React.ReactNode>>()
      .mockImplementationOnce(async () => {
        await pending.promise;
        throw new Error('offline');
      })
      .mockResolvedValue(() => <p>Loaded dialog</p>);
    const Dialog = lazyDialog(load);
    const onClose = vi.fn();
    const { unmount } = render(<Dialog onClose={onClose} />);
    unmount();
    await act(async () => {
      pending.resolve();
      await pending.promise;
    });
    render(<Dialog onClose={onClose} />);
    expect(await screen.findByText('Loaded dialog')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('DOCE-ENTRY-2.4 shows a localized error in the picker until the writer reopens it', async () => {
    const load = vi.spyOn(SURFACE_LOADERS, 'symbols').mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    const state = EditorState.create({ doc: parseMarkup('<p>Symbols</p>') });
    const view = new EditorView(document.createElement('div'), { state });
    const context = createEditorContext(view, state, {
      isEditable: true,
      labels: { ...DEFAULT_EDITOR_LABELS, surfaceUnavailable: 'Reopen the symbol picker.' },
    });
    const picker = () => (
      <EditorStoreScope context={context}>
        <SymbolButton
          symbols={[{ id: 'greek', label: 'Greek', characters: [{ char: 'Ω', name: 'Omega' }] }]}
        />
      </EditorStoreScope>
    );
    const { rerender } = render(picker());
    const button = screen.getByRole('button', { name: 'Symbol' });
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Reopen the symbol picker.');
    rerender(picker());
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(button);
    expect(await screen.findByRole('grid', { name: 'Symbol' })).toBeInTheDocument();
    view.destroy();
  });
});
