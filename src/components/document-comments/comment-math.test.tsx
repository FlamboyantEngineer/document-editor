import { UiProvider } from '@flamboyantengineer/ui-components/core';
import type { MathRenderer } from '@flamboyantengineer/ui-components/math-preview';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Harness, thread } from '../../../test/comment-fixtures.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { createMemoryHost } from '../../host/index.js';

installEditorDom();

const hostWith = (body: string) =>
  createMemoryHost({
    person: { id: 'ada', name: 'Ada Lovelace' },
    comments: { threads: { doc: [thread('open', 'open', body)] } },
  });

/** A renderer that names the source it typesets and who typeset it. */
const named =
  (by: string): MathRenderer =>
  (source) =>
    Promise.resolve({ ok: true, mathml: `<math><mi>${by}:${source}</mi></math>` });

const margin = () => screen.getByRole('list', { name: 'Comments' });

describe('comment math', () => {
  it('DOCE-COMMENTS-4.14 typesets math in Markdown comments with the given renderer', async () => {
    render(
      <Harness
        host={hostWith('Area is $x^2$ here')}
        options={{ format: 'markdown-inline', renderMath: named('host') }}
      />,
    );
    const typeset = await within(margin()).findByText('host:x^2');
    // MathML elements are not HTML elements in the DOM, so the test reads their names.
    expect(typeset.localName).toBe('mi');
    expect(within(margin()).queryByText(/\$x\^2\$/)).not.toBeInTheDocument();
  });

  it('DOCE-COMMENTS-4.14 typesets with the provider’s renderer when given none', async () => {
    render(
      <UiProvider renderMath={named('provider')}>
        <Harness host={hostWith('Area is $x^2$ here')} options={{ format: 'markdown-inline' }} />
      </UiProvider>,
    );
    const typeset = await within(margin()).findByText('provider:x^2');
    expect(typeset.localName).toBe('mi');
  });

  it('DOCE-COMMENTS-4.14 typesets with KaTeX by default', async () => {
    render(
      <Harness host={hostWith('Area is $x^2$ here')} options={{ format: 'markdown-inline' }} />,
    );
    const typeset = await within(margin()).findByText('x', { selector: 'mi' });
    expect(typeset.closest('math')).not.toBeNull();
  });

  it('DOCE-COMMENTS-4.14 keeps the dollars as text with math off or in plain comments', async () => {
    const body = 'Costs $5 and $x^2$ here';
    const { unmount } = render(
      <Harness
        host={hostWith(body)}
        options={{ format: 'markdown-inline', math: false, renderMath: named('host') }}
      />,
    );
    expect(await within(margin()).findByText(body)).toBeInTheDocument();
    unmount();
    render(<Harness host={hostWith(body)} options={{ renderMath: named('host') }} />);
    expect(await within(margin()).findByText(body)).toBeInTheDocument();
    expect(within(margin()).queryByText(/host:/)).not.toBeInTheDocument();
  });
});
