import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installEditorDom } from '../../../test/editor-dom.js';
import { openSections } from '../../../test/property-sections.js';
import {
  LOADED,
  nameField,
  rename,
  saveButton,
  SLOW,
  storeOf,
} from '../../../test/template-workspace.js';
import { TemplateWorkspace, type TemplateWorkspaceParts } from './template-workspace.js';

installEditorDom();

const styles = () => screen.getByRole('button', { name: /^Text styles\b/ });

describe('TemplateWorkspace drafts', () => {
  it(
    'DOCE-TEMPLATE-EDITOR-3.1 keeps the properties section expanded across template changes',
    async () => {
      const store = storeOf(
        { formatVersion: 1, id: 'report', name: 'Report' },
        { formatVersion: 1, id: 'letter', name: 'Letter' },
      );
      const props = {
        host: { templates: store },
        defaultPanelExpanded: true,
        renderPreview: () => null,
      };
      const { rerender } = render(<TemplateWorkspace {...props} templateId="report" />);
      const user = userEvent.setup();
      await nameField();
      await openSections(user, 'Text styles');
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
        host: { templates: store },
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
      const props = {
        host: { templates: store },
        defaultPanelExpanded: true,
        renderPreview: () => null,
      };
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
      render(
        <TemplateWorkspace
          defaultTemplateId="report"
          defaultPanelExpanded
          host={{ templates: store }}
        />,
      );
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

  it(
    'DOCE-TEMPLATE-EDITOR-3.19 holds Save while the template breaks a rule, says so and shows the settings',
    async () => {
      const user = userEvent.setup();
      const store = storeOf({ formatVersion: 1, id: 'report', name: 'Report' });
      render(<TemplateWorkspace defaultTemplateId="report" host={{ templates: store }} />);
      await waitFor(() => expect(saveButton()).toBeDisabled(), LOADED);
      expect(screen.queryByText(/marked as not valid/)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Expand Template panel' }));
      await openSections(user, 'Page');
      const settings = screen.getByRole('region', { name: 'Document settings' });
      const top = within(settings).getByRole('textbox', { name: 'Top margin' });
      await user.clear(top);
      await user.type(top, '400{Enter}');
      expect(saveButton()).toBeDisabled();
      expect(
        screen.getByText('Correct the settings marked as not valid to save the template.'),
      ).toBeInTheDocument();
      expect(top).toHaveAttribute('aria-invalid', 'true');
      await user.clear(top);
      await user.type(top, '20{Enter}');
      expect(screen.queryByText(/marked as not valid/)).not.toBeInTheDocument();
      await user.click(saveButton());
      await waitFor(async () => {
        const loaded = await store.load('report');
        expect(loaded.ok && loaded.value.template.page?.margins?.top).toBe('20mm');
      }, LOADED);
    },
    SLOW,
  );

  it(
    'DOCE-TEMPLATE-EDITOR-3.19 opens the settings from the message, so a stored template that breaks a rule is corrected there',
    async () => {
      const user = userEvent.setup();
      // A stored template that breaks a bound still opens.
      const store = storeOf({
        formatVersion: 1,
        id: 'report',
        name: 'Report',
        styles: { paragraph: { lineHeight: 40 } },
      });
      render(<TemplateWorkspace defaultTemplateId="report" host={{ templates: store }} />);
      await user.click(await screen.findByRole('button', { name: 'Show the settings' }, LOADED));
      const settings = await screen.findByRole('region', { name: 'Document settings' });
      expect(
        within(settings).getByText(
          'template.styles.paragraph.lineHeight must be from 0.5 to 5 times the font size',
        ),
      ).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'DOCE-TEMPLATE-EDITOR-3.19 holds Save As and Keep my changes while a header takes too much room',
    async () => {
      const user = userEvent.setup();
      const template = { formatVersion: 1, id: 'report', name: 'Report' } as const;
      const store = storeOf(template);
      render(
        <TemplateWorkspace
          defaultTemplateId="report"
          defaultPanelExpanded
          host={{ templates: store }}
          renderPreview={() => null}
        />,
      );
      await nameField();
      await store.save('report', {
        template: { ...template, name: 'Theirs' },
        baseRevision: 'rev-1',
      });
      await rename(user, 'Mine');
      await user.click(saveButton());
      const keep = await screen.findByRole('button', { name: 'Keep my changes' }, LOADED);
      await openSections(user, 'Header & footer');
      const height = screen.getByRole('textbox', { name: 'Header height' });
      await user.type(height, '99999{Enter}');
      expect(height).toHaveAttribute('aria-invalid', 'true');
      const saveAs = screen.getByRole('button', { name: /^Save as/i });
      expect(saveAs).toBeDisabled();
      expect(keep).toBeDisabled();
      await expect(store.list()).resolves.toMatchObject({
        value: [{ id: 'report', revision: 'rev-2' }],
      });
      await user.clear(height);
      await user.type(height, '40{Enter}');
      expect(saveAs).toBeEnabled();
      await user.click(keep);
      await waitFor(
        () =>
          expect(store.load('report')).resolves.toMatchObject({
            value: { revision: 'rev-3', template: { name: 'Mine', header: { height: '40px' } } },
          }),
        LOADED,
      );
    },
    SLOW,
  );

  it(
    'DOCE-TEMPLATE-EDITOR-3.19 refuses an invalid preview change when the host omits the properties',
    async () => {
      const user = userEvent.setup();
      const store = storeOf({ formatVersion: 1, id: 'report', name: 'Report' });
      render(
        <TemplateWorkspace
          defaultTemplateId="report"
          host={{ templates: store }}
          renderLayout={({ toolbar, messages, preview }) => (
            <>
              {toolbar}
              {messages}
              {preview}
            </>
          )}
          renderPreview={({ onRegionChange }) => (
            <button
              type="button"
              onClick={() =>
                onRegionChange?.({
                  region: 'header',
                  section: null,
                  content: [{ type: 'pageBreak' }],
                })
              }
            >
              Insert page break in header
            </button>
          )}
        />,
      );
      await user.click(
        await screen.findByRole('button', { name: 'Insert page break in header' }, LOADED),
      );
      await user.click(saveButton());
      expect(
        (await screen.findAllByText(/template\.header\.content.*a page break/, {}, LOADED)).length,
      ).toBeGreaterThan(0);
      await expect(store.load('report')).resolves.toMatchObject({
        value: { revision: 'rev-1' },
      });
    },
    SLOW,
  );
});
