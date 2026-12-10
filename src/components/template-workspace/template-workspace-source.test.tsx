import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { deferred } from '../../../test/deferred.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { LOADED, nameField, rename, SLOW, storeOf } from '../../../test/template-workspace.js';
import type { TemplateFile } from '../../model/index.js';
import { TemplateWorkspace, type TemplateWorkspaceParts } from './template-workspace.js';
import { useTemplateWorkspace } from './use-template-workspace.js';

installEditorDom();

const report: TemplateFile = { formatVersion: 1, id: 'report', name: 'Report' };
const letter: TemplateFile = { formatVersion: 1, id: 'letter', name: 'Letter' };
const editor = ({ tabs, toolbar, panel, properties }: TemplateWorkspaceParts) => (
  <>
    {tabs}
    {toolbar}
    {panel(properties)}
  </>
);

describe('Template workspace source changes', () => {
  it.each(['controlled', 'uncontrolled'])(
    'DOCE-TEMPLATE-EDITOR-3.7 saves the original draft to its own store on a %s store change',
    async (mode) => {
      const first = storeOf(report);
      const second = storeOf({ ...report, name: 'Other report' });
      const route =
        mode === 'controlled' ? { templateId: 'report' } : { defaultTemplateId: 'report' };
      const { rerender } = render(
        <TemplateWorkspace renderLayout={editor} {...route} host={{ templates: first }} />,
      );
      const user = userEvent.setup();
      await rename(user, 'Revised report');
      rerender(<TemplateWorkspace renderLayout={editor} {...route} host={{ templates: second }} />);
      const confirm = await screen.findByRole('alertdialog');
      await user.click(within(confirm).getByRole('button', { name: /^Save/ }));
      await waitFor(() =>
        expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Other report'),
      );
      await expect(first.load('report')).resolves.toMatchObject({
        value: { template: { name: 'Revised report' } },
      });
      await expect(second.load('report')).resolves.toMatchObject({ value: { revision: 'rev-1' } });
    },
    SLOW,
  );

  it('DOCE-TEMPLATE-EDITOR-3.9 finishes creating a template without changing the route after unmount', async () => {
    const store = storeOf();
    const create = store.create.bind(store);
    const requested = deferred<() => void>();
    store.create = (draft) =>
      new Promise((resolve) => {
        requested.resolve(() => resolve(create(draft)));
      });
    const changes: (string | null)[] = [];
    const { result, unmount } = renderHook(() =>
      useTemplateWorkspace({
        store,
        onTemplateIdChange: (id) => changes.push(id),
      }),
    );
    await act(async () => {
      result.current.createTemplate();
    });
    await act(async () => {
      result.current.change(report);
    });
    const saving = result.current.save();
    const release = await requested.promise;
    unmount();
    release();
    await saving;
    await expect(store.load('report')).resolves.toMatchObject({ value: { template: report } });
    expect(changes).toEqual([null]);
  });

  it.each(['Delete', 'Save as…'])(
    'DOCE-TEMPLATE-EDITOR-3.9 closes %s for the previous template after a route change',
    async (label) => {
      const store = storeOf(report, letter);
      const props = { host: { templates: store }, canDelete: true, renderLayout: editor };
      const { rerender } = render(<TemplateWorkspace {...props} templateId="report" />);
      await nameField();
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: label }));
      const role = label === 'Delete' ? 'alertdialog' : 'dialog';
      expect(await screen.findByRole(role)).toBeVisible();
      rerender(<TemplateWorkspace {...props} templateId="letter" />);
      await screen.findByDisplayValue('Letter', {}, LOADED);
      expect(screen.queryByRole(role)).not.toBeInTheDocument();
    },
    SLOW,
  );

  it('DOCE-TEMPLATE-EDITOR-3.5 clears an old history read error while waiting for the next template', async () => {
    const store = storeOf(report, letter);
    let release: (() => void) | undefined;
    store.versions = (id) =>
      id === 'report'
        ? Promise.reject(new Error('Report history offline'))
        : new Promise((resolve) => {
            release = () => resolve({ ok: true, value: [] });
          });
    const props = {
      host: { templates: store },
      renderLayout: ({ history, preview }: TemplateWorkspaceParts) => (
        <>
          {history}
          {preview}
        </>
      ),
      renderPreview: ({ template }: { template: TemplateFile }) => <p>{template.name} preview</p>,
    };
    const { rerender } = render(<TemplateWorkspace {...props} templateId="report" />);
    expect(await screen.findByText('Report history offline')).toBeVisible();
    rerender(<TemplateWorkspace {...props} templateId="letter" />);
    await screen.findByText('Letter preview');
    expect(screen.queryByText('Report history offline')).not.toBeInTheDocument();
    await act(async () => {
      release?.();
    });
    expect(await screen.findByText('No versions')).toBeVisible();
  });
});
