import { render, renderHook, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { installEditorDom } from '../../../test/editor-dom.js';
import type { EditorHost } from '../../host/adapters.js';
import { FULL_CAPABILITIES, READ_ONLY_CAPABILITIES } from '../../host/capabilities.js';
import { createMemoryHost } from '../../host/memory-host.js';
import type { DocumentFile } from '../../model/format/document-format.js';
import { DocumentEditor } from '../document-editor/document-editor.js';
import { DocumentSessionBoundary, useDocumentSession } from './document-session.js';

const DOCUMENT: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [{ type: 'text', text: 'Hello' }],
        },
      ],
    },
  ],
};

function Host({ host, documentId }: { host: EditorHost; documentId: string }) {
  const session = useDocumentSession({ host, documentId, mode: 'store', autosaveDelay: 0 });
  if (!session) return null;
  return (
    <DocumentSessionBoundary
      session={session}
      fallback={<p>Opening</p>}
      renderError={(error) => <p role="alert">{error?.kind}</p>}
    >
      {(props) => <DocumentEditor {...props} aria-label="Report" />}
    </DocumentSessionBoundary>
  );
}

const stored = async (host: EditorHost) => {
  const loaded = await host.documents.load('doc');
  return loaded.ok ? JSON.stringify(loaded.value.content) : '';
};

installEditorDom();

describe('DocumentSessionBoundary', () => {
  it('DOCE-SESSION-1.6 DOCE-SESSION-2.1 shows the fallback, then the editor, and saves what is typed', async () => {
    const user = userEvent.setup();
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    render(<Host host={host} documentId="doc" />);
    expect(screen.getByText('Opening')).toBeInTheDocument();
    const editor = await screen.findByRole('textbox', { name: 'Report' });
    expect(editor).toHaveTextContent('Hello');
    // What the editor derives on opening, such as heading levels, is not a change to save.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    const versions = await host.versions?.list('doc');
    expect(versions?.ok && versions.value).toHaveLength(1);
    // The pages, drawn in a view of their own once laid out (DOCE-EDITOR-1.8), take the typing:
    // a click before they settle lands on the view they replace (DOCE-EDITOR-6.12).
    await vi.waitFor(() =>
      expect(
        screen.getByRole('textbox', { name: 'Report' }).closest('.de-document-editor'),
      ).toHaveAttribute('data-layout-state', 'settled'),
    );
    await user.click(screen.getByRole('textbox', { name: 'Report' }));
    await user.keyboard('!');
    await vi.waitFor(async () => expect(await stored(host)).toContain('!'));
  });

  it('DOCE-SESSION-2.1 DOCE-PAGINATION-8.4 saves the variable texts a writer’s editor stores on opening an older file', async () => {
    // A file stored before the document kept its variables' texts (DOCE-FORMAT-1.7).
    const older: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'a0000001' },
              content: [
                { type: 'text', text: 'About ' },
                { type: 'variable', attrs: { key: 'document.name' } },
              ],
            },
          ],
        },
      ],
    };
    const host = createMemoryHost({ documents: [{ id: 'doc', content: older }] });
    const variables = {
      value: (key: string) => (key === 'document.name' ? 'Interface notes' : null),
    };
    function Writer() {
      const session = useDocumentSession({
        host,
        documentId: 'doc',
        mode: 'store',
        autosaveDelay: 0,
      });
      if (!session) return null;
      return (
        <DocumentSessionBoundary session={session}>
          {(props) => <DocumentEditor {...props} variables={variables} aria-label="Report" />}
        </DocumentSessionBoundary>
      );
    }
    render(<Writer />);
    await screen.findByRole('textbox', { name: 'Report' });
    // No other edit: the texts alone are a change to save.
    await vi.waitFor(async () =>
      expect(JSON.parse(await stored(host))).toMatchObject({
        values: { 'document.name': 'Interface notes' },
      }),
    );
  });

  it('DOCE-SESSION-1.6 shows the error of a document that cannot load', async () => {
    render(<Host host={createMemoryHost()} documentId="missing" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('not-found');
  });

  it('DOCE-SESSION-1.6 shows a reader the document read-only', async () => {
    const host = createMemoryHost({
      documents: [{ id: 'doc', content: DOCUMENT }],
      capabilities: READ_ONLY_CAPABILITIES,
    });
    const { container } = render(<Host host={host} documentId="doc" />);
    await screen.findByRole('textbox', { name: 'Report' });
    expect(container.querySelector('.de-document-editor')).toHaveAttribute('data-mode', 'reading');
  });

  it('DOCE-SESSION-1.6 attributes a suggester’s typed text to the host’s current person', async () => {
    const user = userEvent.setup();
    const host = createMemoryHost({
      documents: [{ id: 'doc', content: DOCUMENT }],
      person: { id: 'grace', name: 'Grace' },
      capabilities: { ...FULL_CAPABILITIES, edit: false, decide: false },
    });
    render(<Host host={host} documentId="doc" />);
    await screen.findByRole('textbox', { name: 'Report' });
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    await user.click(screen.getByRole('textbox', { name: 'Report' }));
    await user.keyboard('!');
    await vi.waitFor(async () => {
      const loaded = await host.documents.load('doc');
      const paragraph = loaded.ok ? loaded.value.content.sections[0]?.content[0] : undefined;
      const typed = paragraph?.content?.[0];
      expect(typed?.text).toBe('!');
      expect(typed?.marks?.[0]).toMatchObject({ type: 'insertion', attrs: { author: 'grace' } });
    });
  });
});

describe('useDocumentSession', () => {
  it('DOCE-SESSION-1.6 never gives the previous document while the next one opens', () => {
    const host = createMemoryHost({
      documents: [
        { id: 'doc', content: DOCUMENT },
        { id: 'other', content: DOCUMENT },
      ],
    });
    const seen: { asked: string; given: string | null }[] = [];
    const { rerender, unmount } = renderHook(
      ({ documentId }: { documentId: string }) => {
        const session = useDocumentSession({ host, documentId, mode: 'store' });
        seen.push({ asked: documentId, given: session?.documentId ?? null });
        return session;
      },
      { initialProps: { documentId: 'doc' } },
    );
    rerender({ documentId: 'other' });
    unmount();
    expect(seen.some(({ given }) => given === 'doc')).toBe(true);
    expect(seen.filter(({ asked, given }) => given !== null && given !== asked)).toEqual([]);
    expect(seen.at(-1)).toEqual({ asked: 'other', given: 'other' });
  });
});
