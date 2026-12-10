import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { openSections } from '../../../test/property-sections.js';
import { readHtmlBlocks } from '../../model/format/html.js';
import { regionContentOf } from '../../model/format/region-content.js';
import { type TemplateFile, validateTemplateFile } from '../../model/index.js';
import { TemplateEditor } from './template-editor.js';

const SLOW = 20_000;
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const headerHtmlButton = () => screen.getByRole('button', { name: 'Header HTML' });
const TEMPLATE: TemplateFile = {
  formatVersion: 1,
  id: 'regions',
  header: { content: [paragraph('Interface notes')] },
  sections: [{ name: 'annex' }, { name: 'appendix', footer: { inherit: true } }],
};

// An editor holding the template it is given, keeping each one it hands back.
function Host({ scope, written }: { scope?: string; written: TemplateFile[] }) {
  const [template, setTemplate] = useState(TEMPLATE);
  return (
    <TemplateEditor
      template={template}
      resolved={template}
      defaultScope={scope}
      onChange={(next) => {
        written.push(next);
        setTemplate(next);
      }}
    />
  );
}

describe('the header’s and footer’s HTML source', () => {
  // The dialog loads on first use; loaded here, the tests do not race its import.
  beforeAll(async () => {
    await import('./region-source-dialog.js');
  });

  it(
    'DOCE-TEMPLATE-EDITOR-1.4 edits a header’s HTML in a dialog and keeps only what the schema knows',
    async () => {
      const user = userEvent.setup();
      const written: TemplateFile[] = [];
      render(<Host written={written} />);
      await openSections(user, 'Header & footer');
      await user.click(screen.getByRole('button', { name: 'Header HTML' }));
      const field = await screen.findByRole('textbox', { name: 'HTML' });
      expect(field).toHaveValue('<p>Interface notes</p>');
      await user.clear(field);
      await user.click(field);
      await user.paste('<p onclick="window.hit=1">Scope</p><script>window.hit=1</script>');
      await user.click(screen.getByRole('button', { name: 'Apply' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(written.at(-1)?.header?.content).toEqual([paragraph('Scope')]);
    },
    SLOW,
  );

  it(
    'DOCE-TEMPLATE-EDITOR-1.4 leaves out the page break, lists and footnote markers only the body holds, and says so',
    async () => {
      const user = userEvent.setup();
      const written: TemplateFile[] = [];
      render(<Host written={written} />);
      await openSections(user, 'Header & footer');
      await user.click(screen.getByRole('button', { name: 'Header HTML' }));
      const field = await screen.findByRole('textbox', { name: 'HTML' });
      expect(screen.queryByText(/leaves out/)).not.toBeInTheDocument();
      await user.clear(field);
      await user.click(field);
      await user.paste(
        '<p>Notes<sup data-footnote-id="n1">1</sup></p><hr data-page-break="manual">' +
          '<div data-toc-block="true" data-toc-type="toc"></div><p>End</p>' +
          '<div class="pm-page-footnotes" data-pm-page-footnotes="true">' +
          '<p class="pm-footnote-entry" data-footnote-id="n1">Note text</p></div>',
      );
      expect(
        await screen.findByText(
          'Applying leaves out what only the body holds: a footnote marker, a page break and a list of contents.',
        ),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Apply' }));
      expect(written.at(-1)?.header?.content).toEqual([paragraph('Notes'), paragraph('End')]);
    },
    SLOW,
  );

  it(
    'DOCE-TEMPLATE-EDITOR-1.4 flags a standalone list token and keeps it available in the source',
    async () => {
      const user = userEvent.setup();
      const written: TemplateFile[] = [];
      render(<Host written={written} />);
      await openSections(user, 'Header & footer');
      await user.click(headerHtmlButton());
      const field = await screen.findByRole('textbox', { name: 'HTML' });
      await user.clear(field);
      await user.click(field);
      await user.paste('<p>{{ list_of_figures }}</p>');
      expect(
        screen.getByText('Remove the body-only list tokens from the source: {{list_of_figures}}.'),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Apply' }));
      expect(written.at(-1)?.header?.content).toEqual([paragraph('{{ list_of_figures }}')]);
      expect(
        await screen.findByText(/template\.header\.content.*the list token {{list_of_figures}}/),
      ).toBeInTheDocument();
      await user.click(headerHtmlButton());
      expect(await screen.findByRole('textbox', { name: 'HTML' })).toHaveValue(
        '<p>{{ list_of_figures }}</p>',
      );
    },
    SLOW,
  );

  it('DOCE-TEMPLATE-EDITOR-1.4 keeps quotes and table cells valid after removing their only block', () => {
    const { content, leftOut } = regionContentOf(
      readHtmlBlocks(
        '<blockquote><hr data-page-break="manual"></blockquote>' +
          '<table><tr><td><div data-toc-block="true" data-toc-type="toc"></div></td>' +
          '<td><p>Kept cell</p></td></tr></table>',
        documentSchema,
        document,
      ),
    );
    expect(leftOut).toEqual(['pageBreak', 'contents']);
    expect(
      validateTemplateFile({ ...TEMPLATE, header: { content } }, { schema: documentSchema }),
    ).toEqual([]);
    expect(content).toMatchObject([
      { type: 'blockquote', content: [{ type: 'paragraph' }] },
      {
        type: 'table',
        content: [
          { type: 'caption' },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', content: [{ type: 'paragraph' }] },
              { type: 'tableCell', content: [paragraph('Kept cell')] },
            ],
          },
        ],
      },
    ]);
  });

  it(
    'DOCE-TEMPLATE-EDITOR-1.4 shows a section the header it inherits, and no source while it takes its parent’s',
    async () => {
      const user = userEvent.setup();
      const written: TemplateFile[] = [];
      const { unmount } = render(<Host scope="annex" written={written} />);
      await openSections(user, 'Header & footer');
      await user.click(screen.getByRole('button', { name: 'Header HTML' }));
      expect(await screen.findByRole('textbox', { name: 'HTML' })).toHaveValue(
        '<p>Interface notes</p>',
      );
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(written).toEqual([]);
      unmount();
      render(<Host scope="appendix" written={written} />);
      await openSections(user, 'Header & footer');
      expect(screen.getByRole('button', { name: 'Footer HTML' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Header HTML' })).toBeEnabled();
    },
    SLOW,
  );

  it(
    'DOCE-TEMPLATE-EDITOR-1.4 closes an open HTML draft when the host switches templates',
    async () => {
      const user = userEvent.setup();
      const written: TemplateFile[] = [];
      const onChange = (next: TemplateFile) => written.push(next);
      const { rerender } = render(<TemplateEditor template={TEMPLATE} onChange={onChange} />);
      await openSections(user, 'Header & footer');
      await user.click(screen.getByRole('button', { name: 'Header HTML' }));
      const field = await screen.findByRole('textbox', { name: 'HTML' });
      await user.clear(field);
      await user.click(field);
      await user.paste('<p>Unapplied edit</p>');
      const next: TemplateFile = {
        ...TEMPLATE,
        id: 'another',
        header: { content: [paragraph('Another heading')] },
      };
      rerender(<TemplateEditor template={next} onChange={onChange} />);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Header HTML' }));
      expect(await screen.findByRole('textbox', { name: 'HTML' })).toHaveValue(
        '<p>Another heading</p>',
      );
      expect(written).toEqual([]);
    },
    SLOW,
  );
});
