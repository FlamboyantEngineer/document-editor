import { UiProvider } from '@flamboyantengineer/ui-components/core';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { expectPresent } from '../../../test/narrowing.js';
import { FULL_CAPABILITIES } from '../../host/capabilities.js';
import { createMemoryHost } from '../../host/memory-host.js';
import type { DocumentFile } from '../../model/format/document-format.js';
import { createDocumentSession } from '../../session/document-session.js';
import { createDocumentVersions, type DocumentVersions } from '../../session/versions.js';
import { useSessionValue } from '../document-session/document-session.js';
import {
  DocumentHistory,
  DocumentHistoryBanner,
  type DocumentHistoryProps,
  getHistoricalEditorProps,
  useDocumentVersions,
} from './document-history.js';

const paragraph = (text: string): DocumentFile => ({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text }] },
      ],
    },
  ],
});

type Markup = 'all' | 'final';

async function openHistory(capabilities = FULL_CAPABILITIES) {
  const host = createMemoryHost({
    capabilities,
    person: { id: 'ada', name: 'Ada Lovelace' },
    documents: [{ id: 'doc', content: paragraph('One') }],
  });
  await host.documents.save('doc', { content: paragraph('Two'), baseRevision: 'rev-1' });
  await host.versions?.rename?.('doc', 'rev-2', 'Draft');
  await host.documents.save('doc', { content: paragraph('Three'), baseRevision: 'rev-2' });
  const session = createDocumentSession({ host, documentId: 'doc', mode: 'store' });
  await session.ready;
  const versions = createDocumentVersions<Markup>({ host, session });
  return { host, session, versions };
}

// A host that shows the document or the version viewed, and keeps its markup through a view.
function Host({
  versions,
  ...props
}: Partial<DocumentHistoryProps<Markup>> & { versions: DocumentVersions<Markup> }) {
  const [markup, setMarkup] = useState<Markup>('all');
  const view = useSessionValue(versions.view);
  const shown = view ? getHistoricalEditorProps(versions, { view }) : null;
  return (
    <>
      <DocumentHistoryBanner versions={versions} onReturn={setMarkup} />
      <p>{`Markup ${markup}`}</p>
      <p>{shown ? `Shown ${shown.state.doc.textContent}` : 'Shown current'}</p>
      <p>{shown?.compare ? `Compared ${shown.compare.previous.textContent}` : null}</p>
      <button type="button" onClick={() => setMarkup('final')}>
        Final
      </button>
      <DocumentHistory
        versions={versions}
        capabilities={FULL_CAPABILITIES}
        returnTo={markup}
        onReturn={setMarkup}
        {...props}
      />
    </>
  );
}

const row = (name: RegExp) => screen.findByRole('row', { name });

// Views a version through its row's actions, as a reader does by default.
async function viewRow(user: ReturnType<typeof userEvent.setup>, element: HTMLElement) {
  await user.click(within(element).getByRole('button', { name: 'Version actions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'View version' }));
}

describe('DocumentHistory', () => {
  it('DOCE-VERSIONS-4.6 lists named versions with the automatic ones folded under them', async () => {
    const { host, versions } = await openHistory();
    render(<Host versions={versions} host={{ identity: host.identity }} />);
    expect(await row(/Draft/)).toBeVisible();
    expect(screen.getAllByRole('row')).toHaveLength(2);
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: /1 earlier version under Draft/ }));
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(await screen.findAllByText(/Ada Lovelace/)).not.toHaveLength(0);
  });

  it('DOCE-VERSIONS-5.4 names an automatic version by its time in the provider zone', async () => {
    const { host, versions } = await openHistory();
    const listed = await host.versions?.list('doc');
    const first = listed?.ok ? listed.value.find((each) => each.revision === 'rev-1') : undefined;
    if (!first) throw new Error('rev-1 is not listed');
    const time = new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Tokyo',
    }).format(new Date(first.savedAt));
    render(
      <UiProvider locale="fr-FR" timeZone="Asia/Tokyo">
        <Host versions={versions} />
      </UiProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /1 earlier version under Draft/ }));
    const older = screen
      .getAllByRole('row', { name: new RegExp(time) })
      .find((each) => !within(each).queryByText('Current'));
    if (!older) throw new Error('no earlier automatic version');
    await viewRow(user, older);
    expect(await screen.findByText(`Viewing ${time}`)).toBeVisible();
  });

  it('DOCE-VERSIONS-4.3 saves a named version', async () => {
    const { versions } = await openHistory();
    render(<Host versions={versions} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Save version…' }));
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Approved');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await row(/Approved/)).toBeVisible();
  });

  it('DOCE-VERSIONS-5.1 DOCE-VERSIONS-5.3 DOCE-VERSIONS-5.4 views a version, then returns to what the reader had', async () => {
    const { versions } = await openHistory();
    render(<Host versions={versions} />);
    const user = userEvent.setup();
    await viewRow(user, await row(/Draft/));
    expect(await screen.findByText('Shown Two')).toBeVisible();
    expect(screen.getByText(/Viewing Draft/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Final' }));
    expect(screen.getByText('Markup final')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Return to the current version' }));
    expect(screen.getByText('Shown current')).toBeVisible();
    expect(screen.getByText('Markup all')).toBeVisible();
  });

  it('DOCE-VERSIONS-5.1 says why a version could not be shown when reading it throws', async () => {
    const { versions } = await openHistory();
    const unread = { ...versions, viewVersion: () => Promise.reject(new Error('Socket closed')) };
    render(<Host versions={unread} />);
    await viewRow(userEvent.setup(), await row(/Draft/));
    expect(await screen.findByText('Socket closed')).toBeVisible();
    expect(screen.getByText('Shown current')).toBeVisible();
  });

  it('DOCE-VERSIONS-5.1 views nothing on a picked row unless asked to, and at once with viewOnPick', async () => {
    const { versions } = await openHistory();
    const { unmount } = render(<Host versions={versions} />);
    const user = userEvent.setup();
    await user.click(await row(/Draft/));
    expect(await row(/Draft/)).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Shown current')).toBeVisible();
    unmount();
    render(<Host versions={versions} viewOnPick />);
    await user.click(await row(/Draft/));
    expect(await screen.findByText('Shown Two')).toBeVisible();
  });

  it('DOCE-VERSIONS-5.2 compares two versions', async () => {
    const { versions } = await openHistory();
    render(<Host versions={versions} />);
    const user = userEvent.setup();
    await user.click(await row(/Draft/));
    await user.click(expectPresent(screen.getAllByRole('row')[0]));
    await waitFor(() => expect(screen.getByRole('button', { name: /compare/i })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: /compare/i }));
    expect(await screen.findByText('Compared Two')).toBeVisible();
    expect(screen.getByText('Shown Three')).toBeVisible();
  });

  it('DOCE-VERSIONS-5.4 DOCE-VERSIONS-1.14 names the settings two compared versions hold otherwise', async () => {
    const { host, versions } = await openHistory();
    const settings: DocumentFile = { ...paragraph('Three'), language: 'fr' };
    const section = expectPresent(settings.sections[0]);
    settings.sections = [{ ...section, name: 'body' }];
    await host.documents.save('doc', { content: settings, baseRevision: 'rev-3' });
    render(<Host versions={versions} />);
    const user = userEvent.setup();
    await user.click(await row(/Draft/));
    await user.click(expectPresent(screen.getAllByRole('row')[0]));
    await waitFor(() => expect(screen.getByRole('button', { name: /compare/i })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: /compare/i }));
    expect(
      await screen.findByText(/Settings changed: document language, section body name/),
    ).toBeVisible();
  });

  it('DOCE-VERSIONS-4.5 drops a pending restore and comparison picks when the session changes', async () => {
    const first = await openHistory();
    const second = await openHistory();
    await second.versions.refreshVersions();
    const { rerender } = render(<Host versions={first.versions} />);
    const user = userEvent.setup();
    const draft = await row(/Draft/);
    await user.click(draft);
    await user.click(within(draft).getByRole('button', { name: 'Version actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Restore version' }));
    expect(await screen.findByRole('alertdialog')).toBeVisible();

    // Both stores use the same document id and revision ids.
    rerender(<Host versions={second.versions} />);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(await row(/Draft/)).toHaveAttribute('aria-selected', 'false');
  });

  it('DOCE-VERSIONS-4.6 offers only what the reader may do', async () => {
    const { versions } = await openHistory();
    const { rerender } = render(
      <Host versions={versions} capabilities={{ ...FULL_CAPABILITIES, saveVersion: false }} />,
    );
    await row(/Draft/);
    expect(screen.queryByRole('button', { name: 'Save version…' })).not.toBeInTheDocument();
    rerender(<Host versions={versions} capabilities={{ ...FULL_CAPABILITIES, history: false }} />);
    expect(screen.getByText('You cannot open this document’s versions.')).toBeVisible();
    expect(screen.queryByRole('row')).not.toBeInTheDocument();
  });

  it('DOCE-VERSIONS-4.8 adds the host’s row actions after its own, for the version of the row', async () => {
    const { versions } = await openHistory();
    const user = userEvent.setup();
    const asked: string[] = [];
    render(
      <Host
        versions={versions}
        capabilities={{ ...FULL_CAPABILITIES, saveVersion: false, edit: false }}
        versionActions={({ version, current }) => [
          {
            id: 'branch',
            label: 'Branch from here',
            onAction: () => asked.push(`${version.revision} ${String(current)}`),
          },
        ]}
      />,
    );
    await user.click(within(await row(/Draft/)).getByRole('button', { name: 'Version actions' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['View version', 'Branch from here']);
    await user.click(screen.getByRole('menuitem', { name: 'Branch from here' }));
    expect(asked).toEqual(['rev-2 false']);
    expect(screen.getByText('Shown current')).toBeVisible();
  });

  it('DOCE-VERSIONS-4.8 tells the host which row is the current version', async () => {
    const { versions } = await openHistory();
    const user = userEvent.setup();
    const asked: string[] = [];
    render(
      <Host
        versions={versions}
        versionActions={({ version, current }) => [
          {
            id: 'branch',
            label: 'Branch',
            onAction: () => asked.push(`${version.revision} ${String(current)}`),
          },
        ]}
      />,
    );
    await row(/Draft/);
    const [first] = screen.getAllByRole('row');
    await user.click(within(expectPresent(first)).getByRole('button', { name: 'Version actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Branch' }));
    expect(asked).toEqual(['rev-3 true']);
  });

  it('DOCE-VERSIONS-4.1 follows the versions of the session it is given', async () => {
    const { host, session } = await openHistory();
    function Count() {
      const versions = useDocumentVersions<Markup>({ host, session });
      const list = useSessionValue(
        versions?.list ?? { get: () => null, subscribe: () => () => undefined },
      );
      return <p>{list ? `${String(list.versions.length)} versions` : 'Following'}</p>;
    }
    const { unmount } = render(<Count />);
    expect(await screen.findByText('3 versions')).toBeVisible();
    unmount();
  });

  it('DOCE-VERSIONS-4.7 follows the session’s capabilities unless given its own', async () => {
    const { versions } = await openHistory({ ...FULL_CAPABILITIES, saveVersion: false });
    render(<Host versions={versions} capabilities={undefined} />);
    await row(/Draft/);
    expect(screen.queryByRole('button', { name: 'Save version…' })).not.toBeInTheDocument();
  });
});
