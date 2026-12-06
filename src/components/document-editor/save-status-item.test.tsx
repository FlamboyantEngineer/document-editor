import { act, render, renderHook, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState, Plugin } from 'prosemirror-state';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { collabUndoKey } from '../../collab/undo-kept.js';
import { createDocumentEditing, type ShortcutOverrides } from '../../engine/index.js';
import { createMemoryHost, type EditorCapabilities, FULL_CAPABILITIES } from '../../host/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import type { SessionConnection } from '../../session/document-session.js';
import type { SessionStatus } from '../../session/status.js';
import { createValueStore } from '../../session/value-store.js';
import { CONNECTION_STATUS_LABELS } from './connection-status.js';
import { DocumentEditor, type DocumentEditorProps } from './document-editor.js';
import { DEFAULT_EDITOR_LABELS } from './editor-labels.js';
import { type EditorSession, useUndoKeptNotice } from './save-status-item.js';

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'article' };

const IDLE: SessionStatus = { load: 'ready', save: 'idle', error: null, dirty: false, draft: null };

// A session whose status the test sets, recording each save it is asked for.
function stubSession(save: () => Promise<boolean> = () => Promise.resolve(true)) {
  let status = IDLE;
  const listeners = new Set<(status: SessionStatus) => void>();
  const session = {
    status: {
      get: () => status,
      subscribe: (listener: (status: SessionStatus) => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    save: vi.fn(save),
  } satisfies EditorSession;
  const setStatus = (next: Partial<SessionStatus>) =>
    act(() => {
      status = { ...status, ...next };
      for (const listener of listeners) listener(status);
    });
  return { session, setStatus };
}

const initial = (options: Parameters<typeof createDocumentEditing>[1] = {}) =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: 'Alpha ' },
                  {
                    type: 'text',
                    text: 'beta',
                    marks: [{ type: 'insertion', attrs: { id: 's1', author: 'grace' } }],
                  },
                ],
              },
            ],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema, options),
  });

function Harness({
  session,
  capabilities,
  shortcuts,
  labels,
  onSave,
  feedback,
}: {
  onSave?: () => void;
  feedback?: DocumentEditorProps['feedback'];
  session?: EditorSession;
  capabilities?: EditorCapabilities;
  shortcuts?: ShortcutOverrides;
  labels?: DocumentEditorProps['labels'];
}) {
  const [state, setState] = useState(() => initial({ shortcuts }));
  const [host] = useState(() => createMemoryHost({ person: { id: 'ada', name: 'Ada Lovelace' } }));
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      statusBar
      aria-label="Report"
      session={session}
      onSave={onSave}
      capabilities={capabilities}
      labels={labels}
      feedback={feedback}
      comments={
        host.comments
          ? {
              store: host.comments,
              documentId: 'doc',
              identity: host.identity,
              presentation: 'cards',
            }
          : undefined
      }
    />
  );
}

installEditorDom();

describe('SaveStatusItem', () => {
  it('DOCE-SESSION-9.1 shows where the session changes stand in the status bar', () => {
    const { session, setStatus } = stubSession();
    const { container } = render(<Harness session={session} />);
    const item = container.querySelector('.de-document-editor__status-item[data-status="save"]');
    if (!(item instanceof HTMLElement)) throw new Error('The save item should show.');
    setStatus({ save: 'dirty', dirty: true });
    expect(within(item).getByText(/unsaved/i)).toBeInTheDocument();
    setStatus({ save: 'saving' });
    expect(within(item).getByText(/saving/i)).toBeInTheDocument();
    setStatus({ save: 'saved', dirty: false });
    expect(within(item).getByText(/saved/i)).toBeInTheDocument();
    setStatus({ save: 'offline' });
    expect(within(item).getByText(/offline/i)).toBeInTheDocument();
  });

  it('DOCE-SESSION-9.7 shows where the room connection is, before the save status', () => {
    const { session } = stubSession();
    const connection = createValueStore<SessionConnection | null>({
      phase: 'connecting',
      gate: { editable: false, locked: false },
    });
    const { container } = render(<Harness session={{ ...session, connection }} />);
    const items = [...container.querySelectorAll('.de-document-editor__status-item')];
    const ids = items.map((element) => element.getAttribute('data-status'));
    expect(ids.indexOf('connection')).toBe(ids.indexOf('save') - 1);
    const item = items[ids.indexOf('connection')];
    if (!(item instanceof HTMLElement)) throw new Error('The connection item should show.');
    expect(item).toHaveTextContent('Connecting…');
    act(() => connection.set({ phase: 'offline', gate: { editable: true, locked: false } }));
    expect(item).toHaveTextContent('Offline');
    act(() => connection.set(null));
    expect(item).toBeEmptyDOMElement();
  });

  it("DOCE-SESSION-9.7 shows the connection in the host's words", () => {
    const { session } = stubSession();
    const connection = createValueStore<SessionConnection | null>({
      phase: 'offline',
      gate: { editable: true, locked: false },
    });
    const words = { ...CONNECTION_STATUS_LABELS, offline: 'Hors ligne' };
    const { container } = render(
      <Harness session={{ ...session, connection }} labels={{ connectionStatus: words }} />,
    );
    const item = container.querySelector('[data-status="connection"]');
    expect(item).toHaveTextContent('Hors ligne');
  });

  it('DOCE-SESSION-9.7 shows no connection item in store mode', () => {
    const { session } = stubSession();
    const { container } = render(<Harness session={session} />);
    expect(
      container.querySelector('.de-document-editor__status-item[data-status="connection"]'),
    ).not.toBeInTheDocument();
  });

  it('DOCE-SESSION-9.1 shows no save item without a session', () => {
    const { container } = render(<Harness />);
    expect(container.querySelector('.de-document-editor__status-bar')).toBeInTheDocument();
    expect(
      container.querySelector('.de-document-editor__status-item[data-status="save"]'),
    ).not.toBeInTheDocument();
  });

  it('DOCE-SESSION-9.1 says why a save failed and retries it', async () => {
    const user = userEvent.setup();
    const { session, setStatus } = stubSession(() => Promise.resolve(false));
    render(<Harness session={session} />);
    setStatus({ save: 'error', dirty: true, error: { kind: 'unavailable', message: 'No store' } });
    expect(screen.getByText('No store')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(session.save).toHaveBeenCalledTimes(1);
    expect(screen.getByText('No store')).toBeInTheDocument();
  });

  it('DOCE-SESSION-3.12 says in plain words that the room stopped taking changes, and Retry asks to open it again', async () => {
    const user = userEvent.setup();
    const { session, setStatus } = stubSession();
    const connection = createValueStore<SessionConnection | null>({
      phase: 'offline',
      gate: { editable: false, locked: false },
    });
    const words = 'Plus de modifications acceptées.';
    const { rerender } = render(<Harness session={{ ...session, connection }} />);
    setStatus({ save: 'error', error: { kind: 'denied', message: 'unauthorized-write' } });
    expect(screen.getByText(DEFAULT_EDITOR_LABELS.roomWriteRefused)).toBeInTheDocument();
    expect(screen.queryByText('unauthorized-write')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(session.save).toHaveBeenCalledTimes(1);
    rerender(<Harness session={{ ...session, connection }} labels={{ roomWriteRefused: words }} />);
    expect(screen.getByText(words)).toBeInTheDocument();
  });

  it('DOCE-SESSION-9.2 saves the session with Mod-S in the editor', async () => {
    const user = userEvent.setup();
    const { session } = stubSession();
    render(<Harness session={session} />);
    await user.click(screen.getByRole('textbox', { name: 'Report' }));
    await user.keyboard('{Control>}s{/Control}');
    expect(session.save).toHaveBeenCalledTimes(1);
    await user.keyboard('{Control>}{Shift>}s{/Shift}{/Control}');
    expect(session.save).toHaveBeenCalledTimes(1);
  });

  it('DOCE-SESSION-9.2 saves with the keys the host remapped save to', async () => {
    const user = userEvent.setup();
    const { session } = stubSession();
    render(<Harness session={session} shortcuts={{ save: 'Mod-e' }} />);
    await user.click(screen.getByRole('textbox', { name: 'Report' }));
    await user.keyboard('{Control>}s{/Control}');
    expect(session.save).not.toHaveBeenCalled();
    await user.keyboard('{Control>}e{/Control}');
    expect(session.save).toHaveBeenCalledTimes(1);
  });

  it('DOCE-SESSION-9.2 keeps the browser save closed without a session, running onSave if given', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const prevented: boolean[] = [];
    const record = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 's') prevented.push(event.defaultPrevented);
    };
    window.addEventListener('keydown', record);
    const { rerender } = render(<Harness />);
    await user.click(screen.getByRole('textbox', { name: 'Report' }));
    await user.keyboard('{Control>}s{/Control}');
    rerender(<Harness onSave={onSave} />);
    await user.keyboard('{Control>}s{/Control}');
    expect(onSave).toHaveBeenCalledTimes(1);
    await user.keyboard('{Control>}{Shift>}s{/Shift}{/Control}');
    expect(onSave).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', record);
    expect(prevented.slice(0, 2)).toEqual([true, true]);
  });

  it('DOCE-SESSION-9.3 offers no accept or reject without the decide capability', () => {
    const { rerender } = render(<Harness capabilities={FULL_CAPABILITIES} />);
    expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument();
    rerender(<Harness capabilities={{ ...FULL_CAPABILITIES, decide: false }} />);
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });

  it('DOCE-SESSION-3.11 tells the reader when the room took back a change, in words the host may replace', () => {
    const lastReload = createValueStore<{ reason: string } | null>(null);
    const { session } = stubSession();
    const notify = vi.fn();
    const { rerender } = render(
      <Harness session={{ ...session, lastReload }} feedback={{ notify }} />,
    );
    act(() => lastReload.set({ reason: 'conflict' }));
    expect(notify).toHaveBeenLastCalledWith({
      tone: 'warning',
      text: DEFAULT_EDITOR_LABELS.roomChangeRefused,
    });

    rerender(
      <Harness
        session={{ ...session, lastReload }}
        feedback={{ notify }}
        labels={{ roomChangeRefused: 'Not kept' }}
      />,
    );
    act(() => lastReload.set({ reason: 'conflict' }));
    expect(notify).toHaveBeenLastCalledWith({ tone: 'warning', text: 'Not kept' });
  });

  it('DOCE-COLLAB-6.11 tells the reader each time an undo kept a block for another person’s text', () => {
    // The shared undo's state as it counts the undos that kept a block.
    const counting = new Plugin({
      key: collabUndoKey,
      state: {
        init: () => ({ link: { parent: null, steps: [] }, kept: 0 }),
        apply: (tr, current) =>
          tr.getMeta('kept') === true ? { ...current, kept: current.kept + 1 } : current,
      },
    });
    let state = EditorState.create({ schema: documentSchema, plugins: [counting] });
    const notify = vi.fn();
    const { rerender } = renderHook(
      ({ shown }: { shown: EditorState }) => useUndoKeptNotice(shown, { notify }, 'Kept'),
      { initialProps: { shown: state } },
    );
    state = state.apply(state.tr.insertText('a', 1));
    rerender({ shown: state });
    expect(notify).not.toHaveBeenCalled();
    state = state.apply(state.tr.setMeta('kept', true));
    rerender({ shown: state });
    expect(notify).toHaveBeenCalledExactlyOnceWith({ tone: 'info', text: 'Kept' });
    rerender({ shown: state.apply(state.tr.insertText('b', 1)) });
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
