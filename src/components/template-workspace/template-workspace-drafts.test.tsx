import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installEditorDom } from '../../../test/editor-dom.js';
import { openSections } from '../../../test/property-sections.js';
import { LOADED, nameField, saveButton, SLOW, storeOf } from '../../../test/template-workspace.js';
import { TemplateWorkspace, type TemplateWorkspaceParts } from './template-workspace.js';

installEditorDom();

describe('TemplateWorkspace drafts', () => {
  it(
    'DOCE-TEMPLATE-EDITOR-3.1 keeps the properties section expanded across template changes',
    async () => {
      const store = storeOf(
        { formatVersion: 1, id: 'report', name: 'Report' },
        { formatVersion: 1, id: 'letter', name: 'Letter' },
      );
      const props = { store, defaultPanelExpanded: true, renderPreview: () => null };
      const { rerender } = render(<TemplateWorkspace {...props} templateId="report" />);
      const user = userEvent.setup();
      await nameField();
      await openSections(user, 'Text styles');
      const styles = () => screen.getByRole('button', { name: /^Text styles\b/ });
      expect(styles()).toHaveAttribute('aria-expanded', 'true');
      rerender(<TemplateWorkspace {...props} templateId="letter" />);
      await screen.findByDisplayValue('Letter', {}, LOADED);
      expect(styles()).toHaveAttribute('aria-expanded', 'true');
    },
    SLOW,
  );

  it(
    'DOCE-TEMPLATE-EDITOR-3.7 guards a focused field draft when the host changes the route',
    async () => {
      const store = storeOf(
        { formatVersion: 1, id: 'report', name: 'Report' },
        { formatVersion: 1, id: 'letter', name: 'Letter' },
      );
      const props = {
        store,
        renderLayout: ({ tabs, panel, properties }: TemplateWorkspaceParts) => (
          <>
            {tabs}
            {panel(properties)}
          </>
        ),
      };
      const { rerender } = render(<TemplateWorkspace {...props} templateId="report" />);
      const user = userEvent.setup();
      const name = await nameField();
      await user.clear(name);
      await user.paste('Updated report');
      expect(name).toHaveFocus();

      rerender(<TemplateWorkspace {...props} templateId="letter" />);
      const confirm = await screen.findByRole('alertdialog');
      await user.click(within(confirm).getByRole('button', { name: /^Save/ }));
      await waitFor(() =>
        expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Letter'),
      );
      await expect(store.load('report')).resolves.toMatchObject({
        value: { template: { name: 'Updated report' } },
      });
    },
    SLOW,
  );

  it(
    'DOCE-TEMPLATE-EDITOR-3.7 keeps an invalid field draft available to correct or discard during navigation',
    async () => {
      const store = storeOf(
        { formatVersion: 1, id: 'report', name: 'Report' },
        { formatVersion: 1, id: 'letter', name: 'Letter' },
      );
      const props = { store, defaultPanelExpanded: true, renderPreview: () => null };
      const { rerender } = render(<TemplateWorkspace {...props} templateId="report" />);
      const user = userEvent.setup();
      await nameField();
      await openSections(user, 'Page');
      const margin = screen.getByRole('textbox', { name: 'Top margin' });
      await user.clear(margin);
      await user.type(margin, '1x');

      rerender(<TemplateWorkspace {...props} templateId="letter" />);
      const confirm = await screen.findByRole('alertdialog');
      await user.click(within(confirm).getByRole('button', { name: /^Save/ }));
      expect(await within(confirm).findByText(/correct/i)).toBeVisible();
      await user.click(within(confirm).getByRole('button', { name: /Discard/ }));
      await waitFor(
        () => expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Letter'),
        LOADED,
      );
      await expect(store.load('report')).resolves.toMatchObject({ value: { revision: 'rev-1' } });
    },
    SLOW,
  );

  it(
    'DOCE-TEMPLATE-EDITOR-1.13 holds Save while a setting’s draft is not valid, and saves it once corrected',
    async () => {
      const user = userEvent.setup();
      const store = storeOf({ formatVersion: 1, id: 'report', name: 'Report' });
      render(<TemplateWorkspace store={store} defaultTemplateId="report" defaultPanelExpanded />);
      await nameField();
      const settings = screen.getByRole('region', { name: 'Document settings' });
      await openSections(user, 'Page');
      const top = within(settings).getByRole('textbox', { name: 'Top margin' });
      await user.clear(top);
      await user.type(top, '1x');
      await user.tab();
      expect(saveButton()).toBeDisabled();
      await user.clear(top);
      await user.type(top, '12');
      // Pressing Save commits the field's draft as focus leaves it, then saves it.
      await user.click(saveButton());
      await waitFor(async () => {
        const loaded = await store.load('report');
        expect(loaded.ok && loaded.value.template.page?.margins?.top).toBe('12mm');
      }, LOADED);
    },
    SLOW,
  );
});
