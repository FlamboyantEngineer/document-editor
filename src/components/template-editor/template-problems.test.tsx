import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { openSections } from '../../../test/property-sections.js';
import type { TemplateFile } from '../../model/index.js';
import { TemplateEditor, type TemplateEditorProps } from './template-editor.js';

const A4 = (margins: Record<string, string>): TemplateFile => ({
  formatVersion: 1,
  id: 'report',
  page: { size: 'A4', margins },
});

const ACROSS = 'leave no room for ten characters of text between the left and right margins';
const DOWN = 'leaves no room for three lines of text between its margins, header and footer';
const PAST = 'takes more than a third of the page between its margins';

// The editor over its own changes, as a host keeps the template it hands back.
function Editor(props: Omit<TemplateEditorProps, 'onChange'> & { changes?: TemplateFile[] }) {
  const [template, setTemplate] = useState(props.template);
  return (
    <TemplateEditor
      {...props}
      template={template}
      onChange={(next) => {
        props.changes?.push(next);
        setTemplate(next);
      }}
    />
  );
}

// The list of problems, once the validator, which loads on first use, has found them.
const problemList = () => screen.findByRole('alert');

describe('the rules a template keeps', () => {
  it('DOCE-TEMPLATE-EDITOR-1.14 marks margins that leave no width, lists why and holds the save until corrected', async () => {
    const user = userEvent.setup();
    const states: string[] = [];
    render(
      <Editor
        template={A4({ left: '105mm', right: '105mm' })}
        onDraftsChange={(state) => states.push(state)}
      />,
    );
    expect(
      within(await problemList()).getByText(`template.page.margins ${ACROSS}`),
    ).toBeInTheDocument();
    expect(states.at(-1)).toBe('invalid');
    await openSections(user, 'Page setup');
    const left = screen.getByRole('textbox', { name: 'Left margin' });
    expect(left).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('textbox', { name: 'Right margin' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByRole('textbox', { name: 'Top margin' })).not.toHaveAttribute('aria-invalid');
    expect(screen.getByText(`Margins ${ACROSS}`)).toBeInTheDocument();
    await user.clear(left);
    await user.type(left, '20{Enter}');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(left).not.toHaveAttribute('aria-invalid');
    expect(states.at(-1)).toBe('clean');
  }, 15_000);

  it('DOCE-TEMPLATE-EDITOR-1.14 says on the top and bottom margins that the page leaves no room down', async () => {
    const user = userEvent.setup();
    render(<Editor template={A4({ top: '146mm', bottom: '146mm' })} />);
    await openSections(user, 'Page setup');
    for (const side of ['Top', 'Bottom']) {
      expect(screen.getByRole('textbox', { name: `${side} margin` })).toHaveAttribute(
        'aria-invalid',
        'true',
      );
    }
    expect(screen.getByRole('textbox', { name: 'Left margin' })).not.toHaveAttribute(
      'aria-invalid',
    );
    expect(screen.getByText(`The page ${DOWN}`)).toBeInTheDocument();
  }, 15_000);

  it('DOCE-TEMPLATE-EDITOR-1.14 marks a length field with the rule it breaks, after its label', async () => {
    const user = userEvent.setup();
    render(
      <Editor
        template={{ formatVersion: 1, id: 'report', footnotes: { spacingToContent: '280mm' } }}
      />,
    );
    await openSections(user, 'Footnotes');
    const space = screen.getByRole('textbox', { name: 'Space above' });
    expect(space).toHaveAttribute('aria-invalid', 'true');
    expect(
      screen.getByText('Space above is larger than the room the page leaves for text'),
    ).toBeInTheDocument();
  }, 15_000);

  it('DOCE-TEMPLATE-EDITOR-1.14 shows a section its own problems and the document its own', async () => {
    const user = userEvent.setup();
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'report',
      sections: [
        { name: 'body' },
        { name: 'pocket', page: { size: 'A7', margins: { left: '35mm', right: '35mm' } } },
      ],
    };
    const { rerender } = render(<Editor template={template} scope={null} />);
    expect(
      within(await problemList()).getByText(`template.sections[1].page.margins ${ACROSS}`),
    ).toBeInTheDocument();
    await openSections(user, 'Page setup');
    expect(screen.getByRole('textbox', { name: 'Left margin' })).not.toHaveAttribute(
      'aria-invalid',
    );
    rerender(<Editor template={template} scope="pocket" />);
    expect(screen.getByRole('textbox', { name: 'Left margin' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  }, 15_000);

  it('DOCE-TEMPLATE-EDITOR-1.14 DOCE-FORMAT-2.4 marks a header height past a third of the page and lists it', async () => {
    const user = userEvent.setup();
    const changes: TemplateFile[] = [];
    render(<Editor template={{ formatVersion: 1, id: 'report' }} changes={changes} />);
    await openSections(user, 'Header & footer');
    const height = screen.getByRole('textbox', { name: 'Header height' });
    await user.type(height, '99999{Enter}');
    expect(
      within(await problemList()).getByText(`template.header.height ${PAST}`),
    ).toBeInTheDocument();
    expect(height).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(`Header height ${PAST}`)).toBeInTheDocument();
    // The value is written, as margins past the page are, and reported until corrected.
    expect(changes.at(-1)?.header?.height).toBe('99999px');
    await user.clear(height);
    await user.type(height, '40{Enter}');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(height).not.toHaveAttribute('aria-invalid');
  }, 15_000);

  it('DOCE-TEMPLATE-EDITOR-1.14 leaves a missing id to the host and validates over what the template inherits', async () => {
    const states: string[] = [];
    // A child of an A0 parent has room for 160 mm regions; without the parent, the base A4 has not.
    const tall = { content: [{ type: 'paragraph' }], height: '160mm' };
    const child: TemplateFile = { formatVersion: 1, id: '', header: tall, footer: tall };
    const parent: TemplateFile = { formatVersion: 1, id: 'poster', page: { size: 'A0' } };
    const { rerender } = render(
      <TemplateEditor
        template={child}
        onChange={() => undefined}
        onDraftsChange={(state) => states.push(state)}
      />,
    );
    expect(
      within(await problemList()).getByText(`template.header.height ${PAST}`),
    ).toBeInTheDocument();
    expect(states.at(-1)).toBe('invalid');
    rerender(
      <TemplateEditor
        template={child}
        resolved={{ ...parent, ...child }}
        onChange={() => undefined}
        onDraftsChange={(state) => states.push(state)}
      />,
    );
    // No error names the missing id, which the host asks for.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(states.at(-1)).toBe('clean');
    // The whole editor renders twice here, which takes over 5 s on a shared CI runner.
  }, 15_000);
});

describe('typed margins', () => {
  it('DOCE-TEMPLATE-EDITOR-1.13 take a decimal comma and a typed unit', async () => {
    const user = userEvent.setup();
    const changes: TemplateFile[] = [];
    render(
      <Editor
        template={{ formatVersion: 1, id: 'letter', page: { size: 'US Letter' } }}
        changes={changes}
      />,
    );
    await openSections(user, 'Page setup');
    const top = screen.getByRole('textbox', { name: 'Top margin' });
    await user.type(top, '0,5{Enter}');
    expect(changes.at(-1)?.page?.margins?.top).toBe('0.5in');
    const left = screen.getByRole('textbox', { name: 'Left margin' });
    await user.type(left, '20 MM{Enter}');
    expect(changes.at(-1)?.page?.margins?.left).toBe('20mm');
    // Shown in the page's own unit.
    expect(left).toHaveValue('0.787401574803');
    const right = screen.getByRole('textbox', { name: 'Right margin' });
    await user.type(right, '2 furlongs');
    expect(right).toHaveAttribute('aria-invalid', 'true');
  }, 15_000);
});
