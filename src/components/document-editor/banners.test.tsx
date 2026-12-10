import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState } from 'prosemirror-state';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { deferred } from '../../../test/deferred.js';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { TEST_FONTS } from '../../../test/served-fonts.js';
import { createDocumentEditing } from '../../engine/index.js';
import type { FontsAdapter, HostResult } from '../../host/index.js';
import {
  BASE_TEMPLATE,
  readDocumentFile,
  type StoredNode,
  type TemplateFile,
} from '../../model/index.js';
import { FONT_TIMEOUT } from '../../pagination/index.js';
import type { SessionStatus } from '../../session/status.js';
import { createValueStore } from '../../session/value-store.js';
import { type DocumentBanner, EDITOR_BANNERS, useReportedFonts } from './banners.js';
import { DocumentEditor, type DocumentEditorProps } from './document-editor.js';
import type { EditorSession, EditorSessionDocument } from './save-status-item.js';

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

const TEMPLATE: TemplateFile = {
  ...BASE_TEMPLATE,
  sections: [{ name: 'cover', editable: false, content: [paragraph('Cover text')] }],
};

const stateWith = (cover: string) =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          { name: 'cover', content: [paragraph(cover)] },
          { name: null, content: [paragraph('Body')] },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema),
  });

function Harness({
  cover = 'Cover text',
  banners,
  editable,
  panels,
  session,
  suggesting,
  template = TEMPLATE,
}: {
  cover?: string;
  template?: TemplateFile;
  banners?: readonly DocumentBanner[];
  editable?: boolean;
  panels?: DocumentEditorProps['panels'];
  session?: EditorSession;
  suggesting?: boolean;
}) {
  const [state, setState] = useState(() => stateWith(cover));
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={template}
      layout="web"
      isEditable={editable}
      isSuggesting={suggesting}
      banners={banners}
      panels={panels}
      session={session}
      aria-label="Report"
    />
  );
}

// A template whose page header holds as many lines as given.
const headerOf = (lines: number): TemplateFile => ({
  ...BASE_TEMPLATE,
  header: {
    content: Array.from({ length: lines }, (_, index) => paragraph(`Header ${String(index)}`)),
  },
});

// The editor on pages, laid out with the served fonts, in a template.
function PagedHarness({ template }: { template: TemplateFile }) {
  const [state, setState] = useState(() =>
    EditorState.create({
      doc: readDocumentFile(
        { formatVersion: 1, sections: [{ name: null, content: [paragraph('Body')] }] },
        documentSchema,
      ).doc,
      plugins: createDocumentEditing(documentSchema),
    }),
  );
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={template}
      layout="page"
      aria-label="Report"
      host={{ fonts: TEST_FONTS }}
    />
  );
}

installEditorDom();

function Dismissable() {
  const [ids, setIds] = useState(['first', 'second', 'third']);
  const banners = ids.map((id) => ({
    id,
    title: `Notice ${id}`,
    onClose: () => setIds((current) => current.filter((each) => each !== id)),
  }));
  return <Harness banners={banners} />;
}

describe('DocumentBanners', () => {
  it('DOCE-EDITOR-7.1 shows the host banners in a named region and dismisses them', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Harness
        banners={[
          { id: 'locked', tone: 'info', title: 'Locked for review' },
          { id: 'offline', description: 'Working offline', onClose },
        ]}
      />,
    );
    const region = screen.getByRole('region', { name: 'Document notices' });
    expect(
      [...region.querySelectorAll('[data-banner]')].map((banner) =>
        banner.getAttribute('data-banner'),
      ),
    ).toEqual(['locked', 'offline']);
    expect(within(region).getByText('Locked for review')).toBeInTheDocument();
    expect(region.closest('.de-document-editor__banners')).toBeInTheDocument();
    await user.click(within(region).getByRole('button', { name: /dismiss/i }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('DOCE-EDITOR-7.10 moves focus to the next banner, then the one before, then the document', async () => {
    const user = userEvent.setup();
    render(<Dismissable />);
    const region = screen.getByRole('region', { name: 'Document notices' });
    const dismissOf = (id: string) => {
      const banner = region.querySelector(`[data-banner="${id}"]`);
      if (!(banner instanceof HTMLElement)) throw new Error(`No banner ${id}`);
      return within(banner).getByRole('button', { name: /dismiss/i });
    };
    dismissOf('second').focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(dismissOf('third')).toHaveFocus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(dismissOf('first')).toHaveFocus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Report' })).toHaveFocus());
  });

  it('DOCE-EDITOR-7.10 leaves focus where the reader moved it while the host removed the banner', async () => {
    const user = userEvent.setup();
    const later = deferred<undefined>();
    function Slow() {
      const [shown, setShown] = useState(true);
      const slow = {
        id: 'slow',
        title: 'Slow',
        onClose: () => void later.promise.then(() => setShown(false)),
      };
      return <Harness banners={[...(shown ? [slow] : []), { id: 'kept', title: 'Kept' }]} />;
    }
    render(<Slow />);
    await user.click(screen.getByRole('button', { name: /dismiss/i }));
    const region = screen.getByRole('region', { name: 'Document notices' });
    region.focus();
    await act(async () => {
      later.resolve(undefined);
      await later.promise;
    });
    expect(screen.queryByText('Slow')).not.toBeInTheDocument();
    expect(region).toHaveFocus();
  });

  it('DOCE-EDITOR-7.5 puts the banners over the top of the document, between the panels', () => {
    render(
      <Harness
        banners={[{ id: 'locked', title: 'Locked for review' }]}
        panels={{
          start: <aside aria-label="Outline">Outline</aside>,
          end: <aside aria-label="Details">Details</aside>,
        }}
      />,
    );
    const region = screen
      .getByRole('region', { name: 'Document notices' })
      .closest('.de-document-editor__banners');
    const center = region?.parentElement;
    expect(center).toHaveClass('de-document-editor__center');
    expect(center?.previousElementSibling).toHaveAccessibleName('Outline');
    expect(center?.parentElement?.lastElementChild).toHaveAccessibleName('Details');
    expect(region?.nextElementSibling).toContainElement(
      screen.getByRole('textbox', { name: 'Report' }),
    );
  });

  it('DOCE-EDITOR-7.5 publishes the height of the banners on the editor while they show', () => {
    const height = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockImplementation(function measured(this: HTMLElement) {
        return this.classList.contains('de-document-editor__banners') ? 48 : 0;
      });
    const banners = [{ id: 'locked', title: 'Locked for review' }];
    const { rerender } = render(<Harness banners={banners} />);
    const editor = screen
      .getByRole('textbox', { name: 'Report' })
      .closest<HTMLElement>('.de-document-editor');
    expect(editor?.style.getPropertyValue('--de-banners-height')).toBe('48px');
    rerender(<Harness banners={[]} />);
    expect(editor?.style.getPropertyValue('--de-banners-height')).toBe('');
    height.mockRestore();
  });

  it('DOCE-EDITOR-7.1 shows no region without banners', () => {
    render(<Harness />);
    expect(screen.queryByRole('region', { name: 'Document notices' })).not.toBeInTheDocument();
  });

  it('DOCE-EDITOR-7.2 offers to bring a document out of step back in line with its template', async () => {
    const user = userEvent.setup();
    render(<Harness cover="Edited cover" />);
    const region = await screen.findByRole('region', { name: 'Document notices' });
    expect(region.querySelector('[data-banner="template-drift"]')).toBeInTheDocument();
    expect(within(region).getByText(/cover \(changed\)/)).toBeInTheDocument();
    await user.click(within(region).getByRole('button', { name: 'Update from template' }));
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Document notices' })).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Cover text')).toBeInTheDocument();
    expect(EDITOR_BANNERS).toContain('template-drift');
  });

  it('DOCE-EDITOR-7.2 names the sections by their label, and shows no drift while suggesting', async () => {
    const labelled: TemplateFile = {
      ...TEMPLATE,
      sections: [
        { name: 'cover', label: 'Cover page', editable: false, content: [paragraph('Cover text')] },
      ],
    };
    const { rerender } = render(<Harness cover="Edited cover" template={labelled} />);
    const region = await screen.findByRole('region', { name: 'Document notices' });
    expect(within(region).getByText(/Cover page \(changed\)/)).toBeInTheDocument();
    rerender(<Harness cover="Edited cover" template={labelled} suggesting />);
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Document notices' })).not.toBeInTheDocument(),
    );
  });

  it('DOCE-EDITOR-7.2 leaves a read document and one in step with its template alone', async () => {
    render(<Harness cover="Edited cover" editable={false} />);
    // The check waits for the document to rest.
    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 600);
        }),
    );
    expect(screen.queryByRole('region', { name: 'Document notices' })).not.toBeInTheDocument();
  });

  it('DOCE-EDITOR-7.6 offers a newer template version, moving to it and bringing locked sections and references in line', async () => {
    const user = userEvent.setup();
    const status: SessionStatus = {
      load: 'ready',
      save: 'idle',
      error: null,
      dirty: false,
      draft: null,
    };
    const newer: TemplateFile = {
      ...TEMPLATE,
      sections: [{ name: 'cover', editable: false, content: [paragraph('New cover')] }],
      references: { formats: { 'internal-heading': 'section {{ref.numbering}} {{ref.title}}' } },
    };
    // A reference to a heading, as the older revision rendered it.
    const cited: StoredNode[] = [
      {
        type: 'heading',
        attrs: { id: 'a0000001', level: 1 },
        content: [{ type: 'text', text: 'Scope' }],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'See ' },
          {
            type: 'text',
            text: 'Scope',
            marks: [
              {
                type: 'reference',
                attrs: { referenceType: 'internal-heading', target: 'a0000001' },
              },
            ],
          },
        ],
      },
    ];
    const initial = () =>
      EditorState.create({
        doc: readDocumentFile(
          {
            formatVersion: 1,
            sections: [
              { name: 'cover', content: [paragraph('Cover text')] },
              { name: null, content: cited },
            ],
          },
          documentSchema,
        ).doc,
        plugins: createDocumentEditing(documentSchema),
      });
    const document = createValueStore<EditorSessionDocument>({
      pin: { id: 'article' },
      templateUpdate: { revision: 'r2', sequence: 2 },
    });
    const setTemplate = vi.fn<NonNullable<EditorSession['setTemplate']>>((pin) => {
      document.set({ pin, templateUpdate: null });
      return Promise.resolve({ ok: true, value: null });
    });
    const session: EditorSession = {
      status: { get: () => status, subscribe: () => () => undefined },
      save: () => Promise.resolve(true),
      document,
      setTemplate,
    };
    function Moving({ template }: { template: TemplateFile }) {
      const [state, setState] = useState(initial);
      return (
        <DocumentEditor
          state={state}
          onStateChange={setState}
          template={template}
          layout="web"
          session={session}
          aria-label="Report"
        />
      );
    }
    const { rerender } = render(<Moving template={TEMPLATE} />);
    const region = await screen.findByRole('region', { name: 'Document notices' });
    expect(region.querySelector('[data-banner="template-update"]')).toBeInTheDocument();
    await user.click(within(region).getByRole('button', { name: 'Use the newer version' }));
    expect(setTemplate).toHaveBeenCalledWith({ id: 'article', revision: 'r2' });
    // The session moved the document: the editor is shown the newer template.
    rerender(<Moving template={newer} />);
    expect(await screen.findByText('New cover')).toBeInTheDocument();
    expect(await screen.findByText('section 1. Scope')).toBeInTheDocument();
  });

  it('DOCE-EDITOR-7.6 says a move to the newer template failed, and keeps offering it', async () => {
    const user = userEvent.setup();
    const status: SessionStatus = {
      load: 'ready',
      save: 'idle',
      error: null,
      dirty: false,
      draft: null,
    };
    const results = [
      { ok: false as const, error: { kind: 'unavailable' as const, message: 'offline' } },
      { ok: false as const, error: { kind: 'conflict' as const } },
    ];
    const setTemplate = vi.fn(() =>
      Promise.resolve(results.shift() ?? { ok: true as const, value: null }),
    );
    const document = { pin: { id: 'article' }, templateUpdate: { revision: 'r2', sequence: 2 } };
    const session: EditorSession = {
      status: { get: () => status, subscribe: () => () => undefined },
      save: () => Promise.resolve(true),
      document: { get: () => document, subscribe: () => () => undefined },
      setTemplate,
    };
    function Moving() {
      const [state, setState] = useState(() =>
        EditorState.create({
          doc: readDocumentFile(
            { formatVersion: 1, sections: [{ name: null, content: [paragraph('Body')] }] },
            documentSchema,
          ).doc,
          plugins: createDocumentEditing(documentSchema),
        }),
      );
      return (
        <DocumentEditor
          state={state}
          onStateChange={setState}
          template={TEMPLATE}
          layout="web"
          session={session}
          aria-label="Report"
        />
      );
    }
    render(<Moving />);
    const region = await screen.findByRole('region', { name: 'Document notices' });
    const use = within(region).getByRole('button', { name: 'Use the newer version' });
    await user.click(use);
    expect(
      await within(region).findByText('The newer version could not be loaded. Try again.'),
    ).toBeInTheDocument();
    // A move a newer change of template replaced is no failure to tell.
    await user.click(use);
    await vi.waitFor(() => expect(setTemplate).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(use).toBeEnabled());
    expect(
      within(region).queryByText('The newer version could not be loaded. Try again.'),
    ).not.toBeInTheDocument();
  });

  it('DOCE-EDITOR-7.6 leaves content alone when a different template appears during a failed move', async () => {
    const user = userEvent.setup();
    const moved = deferred<HostResult<null>>();
    const document = { pin: { id: 'article' }, templateUpdate: { revision: 'r2', sequence: 2 } };
    const session: EditorSession = {
      status: {
        get: () => ({ load: 'ready', save: 'idle', error: null, dirty: false, draft: null }),
        subscribe: () => () => undefined,
      },
      save: () => Promise.resolve(true),
      document: { get: () => document, subscribe: () => () => undefined },
      setTemplate: () => moved.promise,
    };
    const other: TemplateFile = {
      ...TEMPLATE,
      sections: [{ name: 'cover', editable: false, content: [paragraph('Unrelated cover')] }],
    };
    const { rerender } = render(<Harness session={session} />);
    await user.click(await screen.findByRole('button', { name: 'Use the newer version' }));
    rerender(<Harness session={session} template={other} />);
    await act(async () => moved.resolve({ ok: false, error: { kind: 'conflict' } }));
    const body = screen.getByRole('textbox', { name: 'Report' });
    expect(within(body).getByText('Cover text')).toBeInTheDocument();
    expect(within(body).queryByText('Unrelated cover')).not.toBeInTheDocument();
  });

  it('DOCE-PAGINATION-5.6 waits the host timeout for the template fonts, five seconds by default', async () => {
    const asked: number[] = [];
    const fonts: FontsAdapter = {
      load: (families, { timeout }) => {
        asked.push(timeout);
        return Promise.resolve({ ok: true, value: [...families] });
      },
    };
    const { result } = renderHook(() => useReportedFonts(fonts, 8000));
    await act(() => result.current.fonts?.load(['Geist'], { timeout: FONT_TIMEOUT }));
    const { result: plain } = renderHook(() => useReportedFonts(fonts));
    await act(() => plain.current.fonts?.load(['Geist'], { timeout: FONT_TIMEOUT }));
    expect(asked).toEqual([8000, 5000]);
  });

  it('DOCE-HOST-1.14.3 passes the report of characters no served face draws on to the host', () => {
    const told: unknown[] = [];
    const fonts: FontsAdapter = {
      load: (families) => Promise.resolve({ ok: true, value: [...families] }),
      unserved(report) {
        told.push({ report, adapter: this === fonts });
      },
    };
    const { result } = renderHook(() => useReportedFonts(fonts));
    result.current.fonts?.unserved?.({ characters: 'مر', scripts: ['Arabic'] });
    expect(told).toEqual([{ report: { characters: 'مر', scripts: ['Arabic'] }, adapter: true }]);
    const plain: FontsAdapter = { load: fonts.load };
    const { result: without } = renderHook(() => useReportedFonts(plain));
    expect(without.current.fonts?.unserved).toBeUndefined();
  });

  it('DOCE-EDITOR-7.3 reports the template fonts that did not load', async () => {
    const fonts: FontsAdapter = {
      load: (families) => Promise.resolve({ ok: true, value: families.slice(0, 1) }),
    };
    const { result } = renderHook(() => useReportedFonts(fonts));
    await act(() => result.current.fonts?.load(['Geist', 'Serif Pro'], { timeout: 10 }));
    expect(result.current.missing).toEqual(['Serif Pro']);
    const failing: FontsAdapter = {
      load: () =>
        Promise.resolve({ ok: false, error: { kind: 'unavailable', message: 'No fonts' } }),
    };
    const { result: failed } = renderHook(() => useReportedFonts(failing));
    await act(() => failed.current.fonts?.load(['Geist'], { timeout: 10 }));
    expect(failed.current.missing).toEqual(['Geist']);
  });

  it('DOCE-PAGINATION-12.7 keeps font reports from a replaced adapter out of the editor', async () => {
    const pending = deferred<HostResult<readonly string[]>>();
    const previous: FontsAdapter = { load: () => pending.promise };
    const next: FontsAdapter = {
      load: () => {
        throw new Error('Font service unavailable');
      },
    };
    const { result, rerender } = renderHook((fonts) => useReportedFonts(fonts), {
      initialProps: previous,
    });
    const oldLoad = result.current.fonts?.load(['Old font'], { timeout: 10 });
    rerender(next);
    await act(() => result.current.fonts?.load(['New font'], { timeout: 10 }));
    expect(result.current.missing).toEqual(['New font']);
    await act(async () => {
      pending.resolve({ ok: true, value: [] });
      await oldLoad;
    });
    expect(result.current.missing).toEqual(['New font']);
  });

  it('DOCE-EDITOR-7.4 holds the banners while the reader presses in the editor', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness banners={[{ id: 'first', title: 'First' }]} />);
    const document = screen.getByText('Body');
    await user.pointer({ keys: '[MouseLeft>]', target: document });
    rerender(
      <Harness
        banners={[
          { id: 'second', title: 'Second' },
          { id: 'first', title: 'First' },
        ]}
      />,
    );
    expect(screen.queryByText('Second')).not.toBeInTheDocument();
    await user.pointer({ keys: '[/MouseLeft]', target: document });
    expect(await screen.findByText('Second')).toBeInTheDocument();
  });

  it('DOCE-EDITOR-7.9 DOCE-PAGINATION-11.10 reports a page header cut off as too tall', async () => {
    const { container, rerender } = render(<PagedHarness template={headerOf(80)} />);
    const banner = () => container.querySelector('[data-banner="regions-clipped"]');
    await vi.waitFor(() => expect(banner()).not.toBeNull(), { timeout: 10_000 });
    expect(banner()).toHaveTextContent('A page header or footer is cut off');
    expect(banner()).toHaveTextContent(
      'The header is taller than a third of the page between its margins',
    );
    // A header that fits takes the banner away with the next layout.
    rerender(<PagedHarness template={headerOf(2)} />);
    await vi.waitFor(() => expect(banner()).toBeNull(), { timeout: 10_000 });
  });

  it('DOCE-EDITOR-7.9 shows no cut-off header for a header that fits', async () => {
    const { container } = render(<PagedHarness template={headerOf(2)} />);
    await vi.waitFor(() =>
      expect(container.querySelector('[data-layout-state="settled"], .pm-page')).not.toBeNull(),
    );
    expect(container.querySelector('[data-banner="regions-clipped"]')).toBeNull();
    expect(EDITOR_BANNERS).toContain('regions-clipped');
  });
});
