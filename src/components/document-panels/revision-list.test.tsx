import { type Key, UiProvider } from '@flamboyantengineer/ui-components/core';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { RevisionList } from './revision-list.js';

const versions = [
  { id: 'new', label: 'Latest', time: '2026-06-02T12:00:00Z', person: { name: 'Morgan' } },
  {
    id: 'old',
    label: 'Draft',
    time: '2026-06-01T12:00:00Z',
    person: { name: 'Avery' },
    children: [{ id: 'auto', time: '2026-06-01T11:00:00Z', person: { name: 'Morgan' } }],
  },
];

function History({
  onCompare,
  onRename,
  onRestore,
}: {
  onCompare?: (keys: [Key, Key]) => void;
  onRename?: (key: Key, label: string) => void | Promise<void>;
  onRestore?: (key: Key) => void | Promise<void>;
}) {
  const [selected, setSelected] = useState<Set<Key>>(new Set());
  return (
    <RevisionList
      aria-label="Versions"
      versions={versions}
      currentKey="new"
      selectedKeys={selected}
      onSelectionChange={setSelected}
      onCompare={onCompare}
      onRename={onRename}
      onRestore={onRestore}
    />
  );
}

describe('Editor revision composition', () => {
  it('DOCE-VERSIONS-4.6 folds automatic versions and filters by naming and author', async () => {
    const user = userEvent.setup();
    render(<History />);
    expect(screen.getAllByRole('row')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: '1 earlier version under Draft' }));
    expect(screen.getAllByRole('row')).toHaveLength(3);
    await user.click(screen.getByRole('switch', { name: 'Named versions only' }));
    expect(screen.getAllByRole('row')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Versions by anyone' }));
    const menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitemradio', { name: 'Avery' }));
    expect(screen.getAllByRole('row')).toHaveLength(1);
    expect(screen.getByRole('row', { name: /Draft/ })).toBeVisible();
  });

  it('DOCE-VERSIONS-5.2 compares selected versions in chronological order', async () => {
    const user = userEvent.setup();
    const compare = vi.fn();
    render(<History onCompare={compare} />);
    await user.click(screen.getByRole('row', { name: /Latest/ }));
    await user.click(screen.getByRole('row', { name: /Draft/ }));
    await user.click(screen.getByRole('button', { name: 'Compare versions' }));
    expect(compare).toHaveBeenCalledWith(['old', 'new']);
  });

  it('DOCE-VERSIONS-4.4 keeps a rejected rename draft and retries it', async () => {
    const user = userEvent.setup();
    const rename = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(undefined);
    render(<History onRename={rename} />);
    const row = screen.getByRole('row', { name: /Draft/ });
    await user.click(within(row).getByRole('button', { name: 'Version actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename version' }));
    const name = screen.getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Updated');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Offline')).toBeVisible();
    expect(name).toHaveValue('Updated');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(rename).toHaveBeenCalledWith('old', 'Updated');
  });
  it('DOCE-VERSIONS-4.5 confirms restoration and retains a failed operation for retry', async () => {
    const user = userEvent.setup();
    const restore = vi
      .fn()
      .mockRejectedValueOnce(new Error('Restore failed'))
      .mockResolvedValue(undefined);
    render(<History onRestore={restore} />);
    expect(
      within(screen.getByRole('row', { name: /Latest/ })).queryByRole('button', {
        name: 'Version actions',
      }),
    ).not.toBeInTheDocument();
    await user.click(
      within(screen.getByRole('row', { name: /Draft/ })).getByRole('button', {
        name: 'Version actions',
      }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Restore version' }));
    expect(restore).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog', { name: 'Restore Draft?' });
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
    expect(await within(dialog).findByText('Restore failed')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
    expect(restore).toHaveBeenCalledWith('old');
  });
});

for (const action of ['rename', 'restore'] as const) {
  for (const change of action === 'restore'
    ? ['removed', 'current', 'callback']
    : ['removed', 'callback']) {
    it(`DOCE-VERSIONS-4.4 DOCE-VERSIONS-4.5 closes a ${action} dialog when its target becomes ${change}`, async () => {
      const user = userEvent.setup();
      const rename = vi.fn();
      const restore = vi.fn();
      const props = {
        'aria-label': 'Versions',
        versions,
        currentKey: 'new',
        onSelectionChange: vi.fn(),
        onRename: rename,
        onRestore: restore,
      };
      const { rerender } = render(<RevisionList {...props} />);
      await user.click(
        within(screen.getByRole('row', { name: /Draft/ })).getByRole('button', {
          name: 'Version actions',
        }),
      );
      await user.click(
        await screen.findByRole('menuitem', {
          name: action === 'restore' ? 'Restore version' : 'Rename version',
        }),
      );
      const role = action === 'restore' ? 'alertdialog' : 'dialog';
      expect(await screen.findByRole(role)).toBeVisible();
      rerender(
        <RevisionList
          {...props}
          versions={
            change === 'removed' ? versions.filter((version) => version.id === 'new') : versions
          }
          currentKey={change === 'current' ? 'old' : 'new'}
          onRename={change === 'callback' && action === 'rename' ? undefined : rename}
          onRestore={change === 'callback' && action === 'restore' ? undefined : restore}
        />,
      );
      await waitFor(() => expect(screen.queryByRole(role)).not.toBeInTheDocument());
      expect(rename).not.toHaveBeenCalled();
      expect(restore).not.toHaveBeenCalled();
      // A transiently unavailable target must not reopen an old confirmation if it returns.
      rerender(<RevisionList {...props} />);
      expect(screen.queryByRole(role)).not.toBeInTheDocument();
    });
  }
}

it('DOCE-VERSIONS-4.5 submits an available target through the latest callback', async () => {
  const user = userEvent.setup();
  const before = vi.fn();
  const after = vi.fn();
  const props = {
    'aria-label': 'Versions',
    versions,
    currentKey: 'new',
    onSelectionChange: vi.fn(),
  };
  const { rerender } = render(<RevisionList {...props} onRestore={before} />);
  await user.click(
    within(screen.getByRole('row', { name: /Draft/ })).getByRole('button', {
      name: 'Version actions',
    }),
  );
  await user.click(await screen.findByRole('menuitem', { name: 'Restore version' }));
  const dialog = await screen.findByRole('alertdialog', { name: 'Restore Draft?' });
  rerender(<RevisionList {...props} onRestore={after} />);
  await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
  expect(before).not.toHaveBeenCalled();
  expect(after).toHaveBeenCalledWith('old');
});

describe('Revision list hooks and empty states', () => {
  it('DOCE-VERSIONS-4.6 emits de-revision-list hooks with row state attributes', async () => {
    const user = userEvent.setup();
    render(<History onCompare={vi.fn()} onRestore={vi.fn()} />);
    const grid = screen.getByRole('grid', { name: 'Versions' });
    expect(grid).toHaveClass('de-revision-list__list');
    expect(grid.closest('.de-revision-list')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Compare versions' }).parentElement).toHaveClass(
      'de-revision-list__toolbar',
    );
    const latest = screen.getByRole('row', { name: /Latest/ });
    expect(latest).toHaveClass('de-revision-list__row');
    expect(latest).toHaveAttribute('data-current', 'true');
    expect(latest).toHaveAttribute('data-named', 'true');
    expect(within(latest).getByText('Latest')).toHaveClass('de-revision-list__title');
    expect(
      within(latest).getByText('Current').closest('.de-revision-list__current'),
    ).not.toBeNull();
    const draft = screen.getByRole('row', { name: /Draft/ });
    expect(draft).not.toHaveAttribute('data-current');
    expect(draft).not.toHaveAttribute('data-expanded');
    expect(within(draft).getByRole('button', { name: 'Version actions' })).toHaveClass(
      'de-revision-list__actions',
    );
    await user.click(screen.getByRole('button', { name: '1 earlier version under Draft' }));
    expect(screen.getByRole('row', { name: /Draft/ })).toHaveAttribute('data-expanded', 'true');
    const nested = screen.getAllByRole('row')[2];
    expect(nested).toHaveAttribute('data-nested', 'true');
    expect(nested).not.toHaveAttribute('data-named');
    expect(nested?.querySelector('.de-revision-list__meta')).not.toBeNull();
    await user.click(within(draft).getByRole('button', { name: 'Version actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Restore version' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.closest('.de-revision-list__dialog')).toHaveAttribute('data-action', 'restore');
  });

  it('DOCE-VERSIONS-4.6 marks a summary and the loading list', () => {
    render(
      <RevisionList
        aria-label="Versions"
        versions={[{ id: 'one', label: 'One', time: '2026-06-01T12:00:00Z', summary: 'Kept' }]}
        onSelectionChange={vi.fn()}
        isLoading
      />,
    );
    expect(screen.getByText('Kept')).toHaveClass('de-revision-list__summary');
    // Loading the history does not add a load-more row to the versions already shown.
    expect(screen.getAllByRole('row')).toHaveLength(1);
    expect(
      screen.getByRole('grid', { name: 'Versions' }).closest('.de-revision-list'),
    ).toHaveAttribute('data-loading', 'true');
  });

  it('DOCE-VERSIONS-4.6 says no version matches when the filters hide every version', async () => {
    const user = userEvent.setup();
    render(
      <RevisionList
        aria-label="Versions"
        versions={[{ id: 'auto', time: '2026-06-01T12:00:00Z' }]}
        onSelectionChange={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('switch', { name: 'Named versions only' }));
    expect(screen.getByText('No matching versions')).toHaveClass('de-revision-list__empty');
    expect(screen.queryByText('No versions')).not.toBeInTheDocument();
  });

  it('DOCE-VERSIONS-4.6 shows only the error when the versions could not be listed', () => {
    render(
      <RevisionList
        aria-label="Versions"
        versions={[]}
        onSelectionChange={vi.fn()}
        error="Offline"
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByText('Offline').closest('.de-revision-list__error')).not.toBeNull();
    expect(screen.queryByText('No versions')).not.toBeInTheDocument();
  });

  it('DOCE-VERSIONS-5.2 ignores select-all, which cannot pick two versions to compare', async () => {
    const user = userEvent.setup();
    const change = vi.fn();
    render(
      <RevisionList
        aria-label="Versions"
        versions={versions}
        selectedKeys={['new']}
        onSelectionChange={change}
      />,
    );
    await user.click(screen.getByRole('row', { name: /Latest/ }));
    change.mockClear();
    await user.keyboard('{Control>}a{/Control}');
    expect(change).not.toHaveBeenCalled();
  });
});

describe('Revision times', () => {
  it('DOCE-VERSIONS-4.6 titles automatic versions in the provider locale and time zone', () => {
    const time = '2026-06-01T20:00:00Z';
    render(
      <UiProvider locale="fr-FR" timeZone="Asia/Tokyo">
        <RevisionList
          aria-label="Versions"
          versions={[
            { id: 'auto', time },
            { id: 'day', time: '2026-06-01' },
            { id: 'odd', time: 'soon' },
          ]}
          onSelectionChange={vi.fn()}
          showFilters={false}
        />
      </UiProvider>,
    );
    const zoned = new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Tokyo',
    }).format(new Date(time));
    const day = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date('2026-06-01'),
    );
    const titles = document.querySelectorAll('.de-revision-list__title');
    expect([...titles].map((title) => title.textContent)).toEqual([
      zoned,
      day,
      expect.stringMatching(/heure inconnue|unknown time/),
    ]);
    expect(screen.queryByText('soon')).not.toBeInTheDocument();
  });
});
